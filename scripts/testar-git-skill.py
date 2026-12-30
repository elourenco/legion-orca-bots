"""Compatibilidade da migração de skill em diretórios e bots descartáveis."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


installer = load("git_skill_installer", ROOT / "instalar.py")
offline = load("git_skill_offline", ROOT / "plugin/instalacao.py")


class GitSkillMigrationTest(unittest.TestCase):
    def test_eight_profiles_and_alias_generation_without_duplicate_paths(self):
        reference = json.loads((ROOT / "config.json").read_text())
        self.assertEqual(len(reference["bots"]), 8)
        developer = next(row for row in reference["bots"] if row["chave"] == "developer")
        self.assertIn("legion-git-specialist", developer["skills"])
        self.assertNotIn("legion-pull-request", developer["skills"])
        config = dict(reference["config"], equipe=installer.equipe(reference["bots"]))
        both = dict(developer, skills=["legion-pull-request", "legion-git-specialist"])
        paths = [str(path) for path, _ in installer.arquivos(both, config)]
        self.assertEqual(len(paths), len(set(paths)))
        for name in ("legion-pull-request", "legion-git-specialist"):
            for resource in ("SKILL.md", "assets/alteracao.md", "scripts/templates.py"):
                self.assertIn(f"skills/{name}/{resource}", paths)
        with TemporaryDirectory() as folder:
            output = Path(folder) / "generated"
            result = subprocess.run([sys.executable, "-B", str(ROOT / "instalar.py"), "--bot", "Developer", "--skill",
                                     "legion-pull-request", "--gerar", str(output)], cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue((output / "developer/skills/legion-git-specialist/SKILL.md").is_file())

    def test_standalone_upgrade_keeps_custom_legacy_skill_and_template_on_repetition(self):
        reference = json.loads((ROOT / "config.json").read_text())
        developer = next(row for row in reference["bots"] if row["chave"] == "developer")
        with TemporaryDirectory() as folder:
            root = Path(folder)
            bot = root / "bots/developer"
            legacy = bot / "skills/legion-pull-request"
            (legacy / "assets").mkdir(parents=True)
            (bot / "bot.json").write_text(json.dumps({"id": "fixture", "name": "Developer", "agent": developer["agente"]}))
            custom = b"# Git customizado\nRegras particulares da equipe.\n"
            template = b"## Resumo privado\n{{resumo}}\n"
            (legacy / "SKILL.md").write_bytes(custom)
            (legacy / "assets/alteracao.md").write_bytes(template)
            command = [sys.executable, "-B", str(ROOT / "instalar.py"), "--bot", "Developer", "--skill", "legion-pull-request",
                       "--aplicar", "--raiz", str(root / "bots")]
            for _ in range(2):
                result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual((legacy / "SKILL.md").read_bytes(), custom)
                self.assertEqual((bot / "skills/legion-git-specialist/SKILL.md").read_bytes(), custom)
                self.assertEqual((bot / "skills/legion-git-specialist/assets/alteracao.md").read_bytes(), template)

    def test_offline_migration_keeps_customization_outside_managed_hash(self):
        canonical = "skills/legion-git-specialist/SKILL.md"
        legacy = "skills/legion-pull-request/SKILL.md"
        desired = (ROOT / canonical).read_bytes()
        alias = (ROOT / legacy).read_bytes()
        custom = b"# Git customizado\nRegra local persistente.\n"
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / Path(legacy).parent).mkdir(parents=True)
            (root / legacy).write_bytes(custom)
            descriptor = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
            try:
                profile = {"developer": {"id": "fixture", "files": [canonical, legacy]}}
                contents = {("developer", canonical): desired, ("developer", legacy): alias}
                changes = offline.plan({"developer": descriptor}, profile, {}, contents)
                inherited = next(change for change in changes if str(change.path) == canonical)
                self.assertEqual(inherited.content, custom)
                self.assertEqual(inherited.own, desired)
                self.assertEqual(offline.managed_digest(inherited), offline.digest(desired))
                (root / Path(canonical).parent).mkdir(parents=True)
                (root / canonical).write_bytes(custom)
                state = {"developer": {"fixture": {canonical: offline.managed_digest(inherited)}}}
                repeated = offline.plan({"developer": descriptor}, profile, state, contents)
                current = next(change for change in repeated if str(change.path) == canonical)
                self.assertEqual(current.status, "preservar")
                self.assertEqual((root / legacy).read_bytes(), custom)
            finally:
                os.close(descriptor)


if __name__ == "__main__":
    unittest.main()
