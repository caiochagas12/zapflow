import argparse
import json
from pathlib import Path

ROOT = Path(__file__).parent

def score(records, rubric):
    by_id = {}
    for record in records:
        ident = record.get("id")
        if ident not in rubric or ident in by_id:
            raise ValueError(f"ID desconhecido ou duplicado: {ident}")
        by_id[ident] = record
    if set(by_id) != set(rubric):
        raise ValueError("EVAL incompleto: todas as cinco respostas são obrigatórias")
    result = {}
    for ident, expected in rubric.items():
        got = by_id[ident]
        checks = set(got.get("checks", []))
        result[ident] = (got.get("choice") == expected["choice"]
                         and set(expected["required_checks"]) <= checks
                         and not set(expected["forbidden_checks"]) & checks)
    return result

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--baseline", required=True, type=Path)
    p.add_argument("--candidate", required=True, type=Path)
    a = p.parse_args()
    rubric = json.loads((ROOT / "rubric.json").read_text(encoding="utf-8"))
    b, c = [score(json.loads(path.read_text(encoding="utf-8")), rubric) for path in (a.baseline, a.candidate)]
    regressions = [k for k in b if b[k] and not c[k]]
    delta = sum(c.values()) - sum(b.values())
    print(json.dumps({"baseline":b,"candidate":c,"baseline_score":sum(b.values()),"candidate_score":sum(c.values()),"delta":delta,"regressions":regressions,"decision":"KEEP_CANDIDATE" if delta >= 1 and not regressions else "NO_EVIDENCE_TO_KEEP_LARGER_SET"},ensure_ascii=False,indent=2))

if __name__ == "__main__":
    main()
