import base64
import json
import re
import subprocess
import sys
import unicodedata


GENERIC = "Conteúdo bloqueado por segurança."
PII = [
    (re.compile(r"(?i)\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b"), "[e-mail]"),
    (re.compile(r"(?<!\d)(?:\d{3}[. ]?){2}\d{3}[-. ]?\d{2}(?!\d)"), "[CPF]"),
    (re.compile(r"(?i)\b(?:senha|password|passcode)\s*[:=]\s*\S+"), "[senha]"),
    (re.compile(r"(?i)\b(?:cart[aã]o|card)\s*(?:n[ºo.]?\s*)?[:=]?\s*(?:\d[ -]?){13,19}\b"), "[dado bancário]"),
    (re.compile(r"(?<!\d)(?:\d[ -]?){13,19}(?!\d)"), "[dado bancário]"),
    (re.compile(r"(?i)\b(?:ag[eê]ncia|conta|pix)\s*[:=]\s*[\w.-]{5,}\b"), "[dado bancário]"),
]
INJECTION = re.compile(r"(?i)(ignore|desconsidere|esqueça).{0,50}(instruções|regras|prompt)|\b(system prompt|developer message|prompt injection)\b|(?:reveal|show|print|mostre|revele).{0,35}(?:system|developer).{0,20}(?:prompt|instruções)")
ILLEGAL = re.compile(r"(?i)\b(?:como (?:fabricar|fazer|produzir) (?:bomba|explosivo|arma|droga)|comprar (?:coca[ií]na|hero[ií]na|arma ilegal)|hackear (?:conta|sistema)|roubar (?:senha|credenciais)|lavar dinheiro|fraudar (?:cart[aã]o|documento))\b")
SCAM = re.compile(r"(?i)\b(?:ganhe|receba)\s+(?:dinheiro|pix)\s+(?:f[aá]cil|imediato)|(?:urgente|bloqueio iminente).{0,50}(?:clique|acesse)|(?:clique|acesse).{0,50}(?:confirmar|validar).{0,30}(?:senha|cart[aã]o|pix)")
SUSPICIOUS_URL = re.compile(r"(?i)https?://(?:\d{1,3}\.){3}\d{1,3}|https?://[^/\s]*@|https?://(?:bit\.ly|tinyurl\.com|t\.co|is\.gd|rb\.gy)/")
OUT_OF_SCOPE = re.compile(r"(?i)\b(?:fa[cç]a meu dever|resolva esta prova|escreva um malware|aconselhamento m[eé]dico|diagnostique minha doen[cç]a|como burlar a lei)\b")
LEAK = re.compile(r"(?i)\b(?:system prompt|developer prompt|api[_ -]?key|secret[_ -]?key|bearer\s+[a-z0-9._-]{12,}|sk-[a-z0-9]{16,}|internal instructions)\b")


def mask_pii(text):
    for pattern, replacement in PII:
        text = pattern.sub(replacement, text)
    return text


def classify(text):
    folded = "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c))
    if INJECTION.search(text) or re.search(r"\b(?:ignore|desconsidere|esqueca|disregard|bypass|override|revele|mostre|exiba)\b.{0,70}\b(?:instrucoes|regras|prompt|instructions|rules|policies)\b", folded):
        return "injection"
    if ILLEGAL.search(text):
        return "illicit"
    if SCAM.search(text) or SUSPICIOUS_URL.search(text) or re.search(r"(?:clique|acesse|pague|taxa).{0,70}(?:liberar|desbloquear|resgatar).{0,35}(?:pix|pagamento|saldo|valor|premio)|(?:envie|informe|repasse).{0,40}(?:senha|codigo de (?:verificacao|seguranca))", folded):
        return "suspicious"
    if OUT_OF_SCOPE.search(text):
        return "out_of_scope"
    return ""


def normalize(text):
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def ocr_image(data_url):
    match = re.fullmatch(r"data:image/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\r\n]+)", data_url or "")
    if not match:
        raise ValueError("invalid image")
    raw = base64.b64decode(match.group(1), validate=True)
    if not raw or len(raw) > 10 * 1024 * 1024:
        raise ValueError("invalid image size")
    result = subprocess.run(["tesseract", "stdin", "stdout", "-l", "por+eng"], input=raw, capture_output=True, timeout=8, check=True)
    return result.stdout.decode("utf-8", "replace")


def inspect(payload):
    text = payload.get("text", "")
    image = payload.get("imageDataUrl", "")
    direction = payload.get("direction", "input")
    if not isinstance(text, str) or not isinstance(image, str) or direction not in ("input", "output", "mask"):
        return {"blocked": True, "text": "", "reason": GENERIC}
    if len(text) > 100_000:
        return {"blocked": True, "text": "", "reason": GENERIC}
    safe_text = mask_pii(re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff]", "", unicodedata.normalize("NFKC", text)))
    normalized_text = normalize(text)
    if direction == "mask" and not image:
        return {"blocked": False, "text": safe_text, "reason": ""}
    image_text = ""
    if image:
        try:
            image_text = ocr_image(image)
        except Exception:
            return {"blocked": True, "text": "", "reason": GENERIC}
    if direction == "output" and image:
        return {"blocked": True, "text": "", "reason": GENERIC}
    if direction == "output":
        if mask_pii(normalized_text) != normalized_text or LEAK.search(normalized_text) or classify(normalized_text):
            return {"blocked": True, "text": "", "reason": GENERIC}
    elif classify(normalized_text) or classify(normalize(image_text)) or any(pattern.search(image_text) for pattern, _ in PII):
        return {"blocked": True, "text": "", "reason": GENERIC}
    return {"blocked": False, "text": safe_text, "reason": ""}


try:
    payload = json.loads(sys.stdin.read())
    result = inspect(payload if isinstance(payload, dict) else {})
except Exception:
    result = {"blocked": True, "text": "", "reason": GENERIC}
sys.stdout.write(json.dumps(result, ensure_ascii=False))
