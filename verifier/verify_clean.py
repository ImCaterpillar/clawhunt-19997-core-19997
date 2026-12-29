"""Clean-copy verification harness: applies reference.patch and alternative.patch
in separate temporary git repositories and runs verifier/run_all.js against each,
plus mutation testing on the reference workspace. Saves evidence/clean_verify.log.
"""
import subprocess, tempfile, shutil, os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOG = ROOT / "evidence" / "clean_verify.log"
LOG.parent.mkdir(exist_ok=True)
out_lines = []

def run(cmd, cwd, env=None, label=None):
    e = dict(os.environ)
    if env: e.update(env)
    r = subprocess.run(cmd, cwd=str(cwd), env=e, capture_output=True, text=True, encoding="utf-8", errors="replace")
    block = f"$ {' '.join(str(c) for c in cmd)}\n[exit_code={r.returncode}]\n{r.stdout}{r.stderr}"
    if label: block = f"\n================ {label} ================\n" + block
    out_lines.append(block)
    print(block[-600:])
    return r

# 1. Initial workspace must FAIL
r_init = run(["node", str(ROOT / "verifier" / "run_all.js")], ROOT,
             {"WORKSPACE_DIR": str(ROOT / "workspace"), "SKIP_MUTANTS": "1"},
             "1. INITIAL WORKSPACE (expect FAIL / non-zero)")

results = {"initial_exit": r_init.returncode}
for name in ("reference", "alternative"):
    with tempfile.TemporaryDirectory(prefix="b5-verify-") as td:
        tmp = Path(td)
        # Copy verifier into clean copy and initial workspace
        shutil.copytree(ROOT / "workspace", tmp / "workspace")
        shutil.copytree(ROOT / "verifier", tmp / "verifier")
        subprocess.run(["git", "init", "-q"], cwd=str(tmp), check=True)
        subprocess.run(["git", "config", "user.email", "bench@example.com"], cwd=str(tmp), check=True)
        subprocess.run(["git", "config", "user.name", "Bench"], cwd=str(tmp), check=True)
        subprocess.run(["git", "add", "."], cwd=str(tmp), check=True)
        subprocess.run(["git", "commit", "-qm", "init"], cwd=str(tmp), check=True)
        r_apply = run(["git", "apply", "--check", str(ROOT / "solution" / f"{name}.patch")], tmp, None, f"{name}.patch git apply --check")
        run(["git", "apply", str(ROOT / "solution" / f"{name}.patch")], tmp, None, f"{name}.patch git apply")
        r_v = run(["node", "verifier/run_all.js"], tmp, {"WORKSPACE_DIR": str(tmp / "workspace"), "SKIP_MUTANTS": "1"},
                  f"2. {name.upper()} PATCH VERIFIER (expect PASS exit 0)")
        results[f"{name}_apply_check_exit"] = r_apply.returncode
        results[f"{name}_exit"] = r_v.returncode
        if name == "reference":
            # Run mutants against clean patched reference workspace
            r_m = run(["node", "verifier/mutants.js"], tmp, {"REFERENCE_WORKSPACE": str(tmp / "workspace")},
                      "3. MUTATION SUITE on reference solution (all must be rejected)")
            results["mutants_exit"] = r_m.returncode

ok = (results["initial_exit"] != 0 and results["reference_apply_check_exit"] == 0
      and results["reference_exit"] == 0 and results["alternative_apply_check_exit"] == 0
      and results["alternative_exit"] == 0 and results["mutants_exit"] == 0)
summary = "\nOVERALL_CLEAN_VERIFY: " + ("PASS" if ok else "FAIL") + " " + str(results) + "\n"
out_lines.append(summary)
print(summary)
LOG.write_text("\n".join(out_lines), encoding="utf-8")
import json
(LOG.parent / "clean_verify_summary.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
raise SystemExit(0 if ok else 1)
