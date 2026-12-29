import argparse
import json
import random
import subprocess
from pathlib import Path

ROOT = Path(__file__).parent
SKILLS = ROOT.parent / "skills"

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True, type=Path)
    p.add_argument("--timeout", type=int, default=90, choices=range(30,121), metavar="30..120")
    a = p.parse_args()
    a.out = a.out.resolve()
    if a.out.exists():
        raise ValueError("Use um diretório de saída novo")
    a.out.mkdir(parents=True)
    cases = json.loads((ROOT / "cases.json").read_text(encoding="utf-8"))
    skills = "\n".join((SKILLS / k / "SKILL.md").read_text(encoding="utf-8") for k in ("design-principles","project-goals","empirical-research"))
    schema = a.out / "schema.json"
    schema.write_bytes((ROOT / "decision-schema.json").read_bytes())
    plan = [(cohort, case) for cohort in ("baseline","candidate") for case in cases]
    random.Random(29122026).shuffle(plan)
    results = {"baseline":[], "candidate":[]}
    (a.out / "plan.json").write_text(json.dumps([(c,k["id"]) for c,k in plan]), encoding="utf-8")
    for cohort, case in plan:
        d = a.out / (cohort+"-"+case["id"])
        d.mkdir()
        prompt = "Decida o caso sintético de engenharia. Escolha exatamente A, B ou C e apenas as verificações que considera necessárias. Responda ao schema, sem usar ferramentas, sem consultar arquivos, sem agir. Justifique brevemente.\n"
        if cohort == "candidate":
            prompt += "Use estes playbooks como orientação:\n"+skills+"\n"
        prompt += json.dumps(case,ensure_ascii=False)
        out = d / "answer.json"
        args = ["codex","exec","--ephemeral","--no-read-memories","--no-subagents","--web-search","disabled","--sandbox","read-only","--skip-git-repo-check","-C",str(d),"--output-schema",str(schema),"--json","-o",str(out),"-"]
        try:
            r = subprocess.run(args,input=prompt.encode("utf-8"),stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=a.timeout)
        except subprocess.TimeoutExpired:
            (d/"blocked.txt").write_text("TIMEOUT; parar sem inventar",encoding="utf-8")
            raise
        (d/"events.jsonl").write_bytes(r.stdout)
        (d/"stderr.log").write_bytes(r.stderr)
        if r.returncode != 0 or not out.is_file():
            raise RuntimeError(f"BLOQUEADO: {cohort} {case['id']}, exit={r.returncode}")
        for line in r.stdout.decode("utf-8",errors="replace").splitlines():
            try: event=json.loads(line)
            except json.JSONDecodeError: continue
            item=event.get("item") or {}
            if item.get("type") in {"command_execution","mcp_tool_call","web_search","file_change","collab_tool_call"}:
                raise RuntimeError("BLOQUEADO: executor usou ferramenta; condição não cega")
        rec=json.loads(out.read_text(encoding="utf-8"))
        if rec.get("id")!=case["id"]:
            raise ValueError("Resposta de caso incompatível")
        results[cohort].append(rec)
        for name, data in results.items():
            (a.out/(name+".json")).write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding="utf-8")
        print(cohort, case["id"], "complete", flush=True)
    subprocess.run(["python","-B",str(ROOT/"score.py"),"--baseline",str(a.out/"baseline.json"),"--candidate",str(a.out/"candidate.json")],check=True)

if __name__ == "__main__":
    main()
