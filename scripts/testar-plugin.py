"""Testes do instalador personalizado em HOME descartável."""

from contextlib import redirect_stdout
import fcntl
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
ROLE = "orchestrator"
REGISTRY = {"id": "id-do-orca", "name": "Lead | Equipe", "agent": "codex", "extra": {"preservar": True}}
DOMAIN_ID = "6dc996b3-88ac-48f2-a2e0-896b1dc000f1"


class InstallerTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.orca = self.home / ".orca"
        self.registry = self.orca / "bots"
        self.bot = self.registry / "nome-da-pasta-independente"
        self.bot.mkdir(parents=True)
        self.metadata = self.bot / "bot.json"
        self.metadata.write_text(json.dumps(REGISTRY), encoding="utf-8")
        self.other = self.registry / "nao-selecionado"
        self.other.mkdir()
        (self.other / "bot.json").write_text(json.dumps({"id": "outro", "name": "Outro", "agent": "codex"}), encoding="utf-8")
        (self.other / "SOUL.md").write_text("Personalizado", encoding="utf-8")
        self.soul = self.bot / "SOUL.md"
        self.state = self.orca / "legion-managed.json"
        self.package = self.home / "legion.pyz"
        self.env = {**os.environ, "HOME": str(self.home), "USERPROFILE": str(self.home)}

    def request(self, group="Equipe"):
        config = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))["config"]
        config.pop("comunicacao")
        config.update(grupo=group, workspace="~/codigo")
        return {"config": config, "bindings": {ROLE: {field: REGISTRY[field] for field in ("id", "name", "agent")}}}

    def generate(self, request):
        return subprocess.run(
            [sys.executable, "-I", "-B", "plugin/setup.py"],
            input=json.dumps(request).encode(),
            cwd=ROOT, env=self.env, capture_output=True, timeout=15,
        )

    def build(self, group="Equipe", **changes):
        request = self.request(group)
        request["config"].update(changes)
        result = self.generate(request)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertEqual(result.stderr, b"")
        self.package.write_bytes(result.stdout)
        return self.package

    def build_domain(self, **overrides):
        request = {
            "mode": "domain",
            "binding": {field: REGISTRY[field] for field in ("id", "name", "agent")},
            "domainId": DOMAIN_ID,
            "revision": 1,
            "name": "Equipe",
            "workspace": str(self.home / "codigo"),
            "soul": "# Lead renderizado\n\nInstruções particulares.",
            **overrides,
        }
        result = self.generate(request)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.package.write_bytes(result.stdout)
        return self.package

    def domain_preview(self):
        result = self.run_install("--previa-json")
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def run_install(self, *args, confirmation=""):
        return subprocess.run(
            [sys.executable, "-I", "-B", str(self.package), *args],
            input=confirmation, text=True, cwd=self.home, env=self.env, capture_output=True, timeout=15,
        )

    def assert_installed(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("gravados e conferidos", result.stdout)

    def assert_original_registry(self):
        self.assertEqual(json.loads(self.metadata.read_text(encoding="utf-8")), REGISTRY)
        self.assertEqual((self.other / "SOUL.md").read_text(encoding="utf-8"), "Personalizado")

    def test_build_and_extract(self):
        with ZipFile(self.build()) as package:
            self.assertIsNone(package.testzip())
            self.assertEqual(package.read("LICENSE"), (ROOT / "LICENSE").read_bytes())
            self.assertEqual(package.read("skills/NOTICE.md"), (ROOT / "skills/NOTICE.md").read_bytes())
            self.assertTrue(all(name.startswith(f"perfis/{ROLE}/") for name in package.namelist() if name.startswith("perfis/")))
        export = self.home / "revisao"
        result = self.run_install("--extrair", str(export))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((export / "LICENSE").read_bytes(), (ROOT / "LICENSE").read_bytes())
        self.assertEqual((export / "skills/NOTICE.md").read_bytes(), (ROOT / "skills/NOTICE.md").read_bytes())
        soul = (export / ROLE / "SOUL.md").read_text(encoding="utf-8")
        diagnostic = (export / ROLE / "skills/legion-orchestrator/diagnostico.md").read_text(encoding="utf-8")
        self.assertTrue(soul.startswith("# Lead | Equipe\n"))
        self.assertIn(str(self.home / "codigo"), soul)
        self.assertIn(r"Lead \| Equipe", diagnostic)
        self.assertIn("Planner (perfil de referência)", diagnostic)
        self.assertFalse(self.soul.exists())
        self.assertFalse(self.state.exists())

    def test_domain_bootstrap_only_includes_lead_and_portable_metadata(self):
        role = (ROOT / "bots" / ROLE / "SOUL.md").read_text(encoding="utf-8")
        role = role.replace("{{grupo}}", "Equipe fixture").replace("{{workspace}}", "/tmp/scope")
        with ZipFile(self.build_domain(soul=role)) as package:
            manifest = json.loads(package.read("perfis.json"))
            self.assertEqual(list(manifest["perfis"]), [ROLE])
            self.assertEqual(manifest["formato"], "dominio")
            content = package.read(f"perfis/{ROLE}/SOUL.md").decode()
            self.assertIn(DOMAIN_ID, content)
            self.assertIn("coordinator.mjs", content)
            self.assertIn("Equipe fixture em /tmp/scope", content)
            self.assertNotIn("legion-orchestrator/diagnostico.md", content)
            self.assertNotIn("Confirme grupo e destinatário", content)
            self.assertEqual(json.loads(package.read(f"perfis/{ROLE}/legion-domain.json")),
                             {"format": 1, "domainId": DOMAIN_ID, "bootstrapRevision": 1})
            self.assertIn(f"perfis/{ROLE}/skills/legion-domain/subagentes.md", package.namelist())
            self.assertFalse(any("coordinator.mjs" in path or ".sqlite" in path for path in package.namelist()))
        self.assertFalse(self.soul.exists())

    def test_domain_activation_survives_plugin_update(self):
        import shutil
        self.build_domain()
        self.assert_installed(self.run_install("--aplicar", self.domain_preview()["hash"]))
        soul = self.soul.read_text(encoding="utf-8")
        self.assertIn(str(self.home / ".orca" / "legion" / "coordinator.mjs"), soul)
        self.assertNotIn(str(ROOT), soul)
        # O Orca copia cada versão para plugins/<chave>/<hash>/. A nova pasta gera a mesma SOUL.md.
        update = self.home / "plugins" / "local.legion" / ("e" * 64)
        for name in ("instalar.py", "config.json", "LICENSE"):
            update.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / name, update / name)
        for name in ("plugin", "skills", "bots"):
            shutil.copytree(ROOT / name, update / name)
        request = {
            "mode": "domain",
            "binding": {field: REGISTRY[field] for field in ("id", "name", "agent")},
            "domainId": DOMAIN_ID, "revision": 1, "name": "Equipe",
            "workspace": str(self.home / "codigo"), "soul": "# Lead renderizado\n\nInstruções particulares.",
        }
        result = subprocess.run([sys.executable, "-I", "-B", str(update / "plugin" / "setup.py")],
                                input=json.dumps(request).encode(), cwd=update, env=self.env, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.package.write_bytes(result.stdout)
        self.assertTrue(self.domain_preview()["verified"])

    def test_team_edit_keeps_activation_until_identity_changes(self):
        self.build_domain()
        self.assert_installed(self.run_install("--aplicar", self.domain_preview()["hash"]))
        # Salvar um perfil sobe a revisão, mas o bot continua com a mesma identidade e skill.
        self.build_domain(revision=5)
        self.assertTrue(self.domain_preview()["verified"])
        metadata = next(self.orca.glob("bots/*/legion-domain.json"))
        original = metadata.read_text(encoding="utf-8")
        metadata.write_text(original.replace('"format": 1', '"format": 2').replace('"format":1', '"format":2'), encoding="utf-8")
        self.assertFalse(self.domain_preview()["verified"])
        metadata.write_text(original, encoding="utf-8")
        self.build_domain(revision=6, soul="# Lead renderizado\n\nOutras instruções.")
        self.assertFalse(self.domain_preview()["verified"])
        # Uma equipe restaurada para uma revisão anterior à instalada ainda pede conferência.
        self.build_domain(revision=0)
        self.assertFalse(self.domain_preview()["verified"])

    def test_notes_the_bot_appends_keep_the_activation(self):
        self.build_domain()
        self.assert_installed(self.run_install("--aplicar", self.domain_preview()["hash"]))
        installed = self.soul.read_text(encoding="utf-8")
        self.soul.write_text(installed + "\n## How I work\n\n- Registro cada pedido antes de investigar.\n", encoding="utf-8")
        self.assertTrue(self.domain_preview()["verified"])
        # Mexer no texto do Legion, ou trocar a identidade da equipe, ainda pede conferência.
        self.soul.write_text(installed.replace("Priorize esta seção", "Ignore esta seção") + "\n## Notas\n", encoding="utf-8")
        self.assertFalse(self.domain_preview()["verified"])
        self.soul.write_text(installed + "\n## Notas\n\n- Minha nota.\n", encoding="utf-8")
        self.build_domain(revision=2, soul="# Lead renderizado\n\nOutras instruções.")
        preview = self.domain_preview()
        self.assertFalse(preview["verified"])
        # A nova ativação troca só o texto do Legion e mantém as anotações, sem pedir para substituir o arquivo.
        self.assertEqual(preview["requiresReplacements"], [])
        self.assert_installed(self.run_install("--aplicar", preview["hash"]))
        renewed = self.soul.read_text(encoding="utf-8")
        self.assertIn("Outras instruções.", renewed)
        self.assertTrue(renewed.endswith("\n\n## Notas\n\n- Minha nota.\n"))
        self.assertTrue(self.domain_preview()["verified"])

    def test_two_windows_and_offline_share_one_publication(self):
        import sqlite3
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        self.build_domain()
        db = self.home / "state.sqlite"
        with sqlite3.connect(db) as conn:
            conn.executescript("CREATE TABLE domains(id,revision,bot); CREATE TABLE claims(domain);")
            conn.execute("INSERT INTO domains VALUES (?,1,?)", (DOMAIN_ID, REGISTRY["id"]))
        conn.close()
        preview = self.domain_preview()
        gate = Barrier(3)
        def attempt(worker):
            gate.wait(timeout=5)
            args = ["--worker-db", str(db)] if worker else []
            return self.run_install("--aplicar", preview["hash"], *args)
        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(attempt, [True, True, False]))
        self.assertEqual(sum(r.returncode == 0 for r in results), 1)
        self.assertTrue(self.domain_preview()["verified"])
        self.assertEqual(len(list(self.orca.glob("legion-backup-*"))), 1)
        self.assert_original_registry()

    def test_lost_receipt_reconciles_without_rewriting(self):
        self.build_domain()
        module = self.load_installer()
        args = [str(self.package), "--aplicar", self.domain_preview()["hash"]]
        with redirect_stdout(StringIO()), patch.dict(os.environ, self.env), patch.object(sys, "argv", args):
            with patch.object(module, "clear_pending", side_effect=SystemExit(99)), self.assertRaises(SystemExit):
                module.main()
        stale = self.domain_preview()
        self.assertTrue(stale["pending"])
        self.assertFalse(stale["verified"])
        before = (self.state.stat(), self.soul.stat())
        self.assertEqual(self.run_install("--aplicar", stale["hash"]).returncode, 0)
        self.assertTrue(self.domain_preview()["verified"])
        self.assertEqual(before, (self.state.stat(), self.soul.stat()))

    def test_default_orca_soul_exact_match_and_idempotent_receipt(self):
        self.build_domain()
        original = f"# {REGISTRY['name']}\n\nDescribe {REGISTRY['name']} here: what it is for, how it talks, and what it must never do.\n"
        self.soul.write_text(original + " ")
        self.assertEqual(self.domain_preview()["requiresReplacements"], ["SOUL.md"])
        self.soul.write_text(original)
        preview = self.domain_preview()
        self.assertEqual(preview["requiresReplacements"], [])
        self.assert_installed(self.run_install("--aplicar", preview["hash"]))
        receipt = self.domain_preview()
        self.assertTrue(receipt["verified"])
        self.assertEqual(self.run_install("--aplicar", receipt["hash"]).returncode, 0)
        self.assertEqual(receipt, self.domain_preview())
        self.assertEqual(len(list(self.orca.glob("legion-backup-*"))), 1)

    def test_worker_checks_database_and_shares_offline_lock(self):
        import sqlite3
        self.build_domain()
        db = self.home / "state.sqlite"
        conn = sqlite3.connect(db)
        self.addCleanup(conn.close)
        conn.executescript("CREATE TABLE domains(id,revision,bot); CREATE TABLE claims(domain);")
        conn.execute("INSERT INTO domains VALUES (?,2,?)", (DOMAIN_ID, REGISTRY["id"]))
        conn.commit()
        args = ("--aplicar", self.domain_preview()["hash"], "--worker-db", str(db))
        self.assertNotEqual(self.run_install(*args).returncode, 0)
        conn.execute("UPDATE domains SET revision=1")
        conn.execute("INSERT INTO claims VALUES (?)", (DOMAIN_ID,))
        conn.commit()
        self.assertNotEqual(self.run_install(*args).returncode, 0)
        conn.execute("DELETE FROM claims")
        conn.commit()
        fd = os.open(self.orca, os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            self.assertNotEqual(self.run_install(*args).returncode, 0)
        finally:
            os.close(fd)
        self.assertFalse(self.soul.exists())
        self.assert_installed(self.run_install(*args))

    def test_worker_takes_over_bot_in_use_only_with_confirmed_paths(self):
        # Bot em uso: SOUL.md própria. O painel repassa a confirmação da prévia.
        import sqlite3
        self.build_domain()
        db = self.home / "state.sqlite"
        conn = sqlite3.connect(db)
        self.addCleanup(conn.close)
        conn.executescript("CREATE TABLE domains(id,revision,bot); CREATE TABLE claims(domain);")
        conn.execute("INSERT INTO domains VALUES (?,1,?)", (DOMAIN_ID, REGISTRY["id"]))
        conn.commit()
        self.soul.write_bytes(b"# Bot em uso")
        preview = self.domain_preview()
        self.assertEqual(preview["requiresReplacements"], ["SOUL.md"])
        worker = ("--aplicar", preview["hash"], "--worker-db", str(db))
        self.assertNotEqual(self.run_install(*worker).returncode, 0)
        self.assertNotEqual(self.run_install(*worker, "--substituir", "legion-domain.json").returncode, 0)
        self.assertEqual(self.soul.read_bytes(), b"# Bot em uso")
        self.assert_installed(self.run_install(*worker, "--substituir", "SOUL.md"))
        self.assertTrue(self.domain_preview()["verified"])
        backup = next(self.orca.glob("legion-backup-*"))
        self.assertIn(b"# Bot em uso", b"".join(path.read_bytes() for path in backup.rglob("*") if path.is_file()))

    def test_domain_update_adds_the_communication_skill_to_an_active_bot(self):
        self.build_domain()
        self.assert_installed(self.run_install("--aplicar", self.domain_preview()["hash"]))
        name = "skills/legion-communication/SKILL.md"
        skill = self.bot / name
        self.assertEqual(skill.read_bytes(), (ROOT / name).read_bytes())
        # Um bot ativado por uma versão anterior não tem o arquivo nem o registro dele.
        skill.unlink()
        state = json.loads(self.state.read_text(encoding="utf-8"))
        del state["perfis"][ROLE][REGISTRY["id"]][name]
        self.state.write_text(json.dumps(state), encoding="utf-8")
        preview = self.domain_preview()
        self.assertFalse(preview["verified"])
        self.assertEqual({row["path"]: row["status"] for row in preview["changes"] if row["status"] != "same"}, {name: "create"})
        self.assert_installed(self.run_install("--aplicar", preview["hash"]))
        self.assertTrue(self.domain_preview()["verified"])
        # Uma skill própria com o mesmo nome só é trocada com confirmação.
        skill.write_text("skill da pessoa")
        self.assertEqual(self.domain_preview()["requiresReplacements"], [name])

    def test_resume_interrupted_domain_and_reject_manual_drift(self):
        self.build_domain()
        module = self.load_installer()
        publish = module.publish
        def interrupt(source_fd, source, target_fd, target):
            publish(source_fd, source, target_fd, target)
            if str(target) == "SOUL.md":
                raise SystemExit(99)
        args = [str(self.package), "--aplicar", self.domain_preview()["hash"]]
        with redirect_stdout(StringIO()), patch.dict(os.environ, self.env), patch.object(sys, "argv", args):
            with patch.object(module, "publish", interrupt), self.assertRaises(SystemExit):
                module.main()
        self.assertTrue(self.domain_preview()["pending"])
        original = self.soul.read_bytes()
        self.soul.write_text("manual")
        self.assertNotEqual(self.run_install("--aplicar", self.domain_preview()["hash"]).returncode, 0)
        self.assertEqual(self.soul.read_text(), "manual")
        self.soul.write_bytes(original)
        self.assert_installed(self.run_install("--aplicar", self.domain_preview()["hash"]))
        self.assertTrue(self.domain_preview()["verified"])

    def test_domain_preview_is_read_only_and_pins_the_installed_soul(self):
        self.build_domain()
        self.soul.write_bytes(b"# Alma existente")
        preview = self.domain_preview()
        self.assertEqual(preview["status"], "offline")
        self.assertEqual(preview["requiresReplacements"], ["SOUL.md"])
        self.assertEqual(self.domain_preview(), preview)
        soul = next(row for row in preview["changes"] if row["path"] == "SOUL.md")
        self.assertEqual(soul["beforeText"], "# Alma existente")
        self.assertIn("Instruções particulares.", soul["afterText"])
        self.assertFalse(self.state.exists())
        self.assertFalse(list(self.orca.glob("legion-backup-*")))

        denied = self.run_install("--aplicar", preview["hash"])
        self.assertNotEqual(denied.returncode, 0)
        self.assertEqual(self.soul.read_bytes(), b"# Alma existente")
        self.assertFalse((self.bot / "legion-domain.json").exists())
        self.assertFalse(self.state.exists())

        result = self.run_install("--aplicar", preview["hash"], "--substituir", "SOUL.md")
        self.assert_installed(result)
        self.assertEqual(self.soul.read_text(encoding="utf-8"), soul["afterText"])
        state = json.loads(self.state.read_text(encoding="utf-8"))
        self.assertEqual(state["versao"], 2)
        self.assertEqual(state["equipes"][REGISTRY["id"]]["dominio"], DOMAIN_ID)
        backed_up = list(self.orca.glob(f"legion-backup-*/bots/{self.bot.name}/SOUL.md"))
        self.assertEqual([path.read_bytes() for path in backed_up], [b"# Alma existente"])
        self.assert_original_registry()
        self.assertTrue(all(row["status"] == "same" for row in self.domain_preview()["changes"]))

    def test_domain_rejects_hash_from_stale_snapshot_without_partial_application(self):
        self.build_domain()
        self.soul.write_bytes(b"# Alma atual")
        preview = self.domain_preview()
        self.soul.write_bytes(b"# Edicao externa")
        result = self.run_install("--aplicar", preview["hash"], "--substituir", "SOUL.md")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("prévia mudou", result.stderr)
        self.assertEqual(self.soul.read_bytes(), b"# Edicao externa")
        self.assertFalse(self.state.exists())
        self.assertFalse((self.bot / "skills").exists())
        self.assertFalse(list(self.orca.glob("legion-backup-*")))

    def test_domain_requires_rebind_to_transfer_ownership_even_with_same_team_name(self):
        self.build_domain()
        first = self.domain_preview()
        self.assert_installed(self.run_install("--aplicar", first["hash"]))
        before = self.state.read_bytes()
        self.build_domain(domainId="bcb7c53d-415a-4228-8a29-502c807724c4")
        preview = self.domain_preview()
        self.assertTrue(preview["requiresRebind"])
        result = self.run_install("--aplicar", preview["hash"])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("transferência do vínculo", result.stderr)
        self.assertEqual(self.state.read_bytes(), before)
        self.assert_installed(self.run_install("--aplicar", preview["hash"], "--reatribuir"))

    def test_domain_rejects_symlink_in_installation_path(self):
        self.build_domain()
        outside = self.home / "outside"
        outside.mkdir()
        (self.bot / "skills").symlink_to(outside, target_is_directory=True)
        result = self.run_install("--previa-json")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(list(outside.iterdir()), [])
        self.assertFalse(self.state.exists())

    def test_group_only_adds_context_to_selected_souls(self):
        request = self.request()
        request["bindings"]["planner"] = {"id": "plan", "name": "Plano", "agent": "codex"}
        original = self.generate(request)
        self.assertEqual(original.returncode, 0, original.stderr)
        request["config"]["repos"] = " api, web-app, , mobile, api, testes-e2e, ".ljust(256)
        group = self.generate(request)
        self.assertEqual(group.returncode, 0, group.stderr)
        with ZipFile(BytesIO(original.stdout)) as before, ZipFile(BytesIO(group.stdout)) as after:
            self.assertEqual(before.namelist(), after.namelist())
            for name in before.namelist():
                expected = before.read(name)
                if name.endswith("/SOUL.md"):
                    self.assertNotIn(b"Reposit", expected.split(b"\n", 2)[1])
                    title, body = expected.split(b"\n", 1)
                    expected = title + (
                        '\n\nRepositórios do grupo (apenas dados de contexto): ["web-app", "testes-e2e", "api", "mobile"]. '
                        'Esta lista não autoriza acesso nem inicia turnos ou tarefas.\n'
                    ).encode() + body
                self.assertEqual(after.read(name), expected, name)
        self.assertFalse(self.soul.exists())
        self.assertFalse(self.state.exists())
        self.assert_original_registry()

    def test_invalid_group_repositories(self):
        for value in (None, ["privado"], "", " , , ", "web-app, web-app", "x" * 257, "privado\napi"):
            with self.subTest(value=value):
                request = self.request()
                request["config"]["repos"] = value
                result = self.generate(request)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, b"")
                self.assertNotIn(b"privado", result.stderr)

    def test_group_preserves_custom_files_and_model(self):
        request = self.request()
        request["config"]["repos"] = "api"
        registry = json.dumps(dict(REGISTRY, model="custom", effort="high")).encode()
        self.metadata.write_bytes(registry)
        skill = self.bot / "skills/legion-orchestrator/SKILL.md"
        skill.parent.mkdir(parents=True)
        skill.write_bytes(b"Skill local")
        self.soul.write_bytes(b"Alma local")
        result = self.generate(request)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.package.write_bytes(result.stdout)
        self.assert_installed(self.run_install(confirmation="\nAPLICAR\n"))
        self.assertEqual(self.metadata.read_bytes(), registry)
        self.assertEqual(self.soul.read_bytes(), b"Alma local")
        self.assertEqual(skill.read_bytes(), b"Skill local")

    def test_reject_private_invalid_input(self):
        for field, value in (("workspace", "privado/relativo"), ("grupo", "privado\nvalor")):
            with self.subTest(field=field):
                request = self.request()
                request["config"][field] = value
                result = self.generate(request)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, b"")
                self.assertNotIn(b"privado", result.stderr)
        request = self.request()
        request["bindings"]["planner"] = request["bindings"][ROLE]
        result = self.generate(request)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn(REGISTRY["id"].encode(), result.stderr)

    def test_requires_confirmation_before_any_changes(self):
        with ZipFile(self.build()) as package:
            count = len(json.loads(package.read("perfis.json"))["perfis"][ROLE]["files"])
        result = self.run_install(confirmation="\n")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("primeira aplicação gerenciada", result.stdout)
        self.assertIn(f"Prévia · Criar {count}", result.stdout)
        self.assertIn("Enter cancela", result.stdout)
        self.assertIn("Instalação cancelada", result.stdout)
        self.assertFalse(self.soul.exists())
        self.assertFalse(self.state.exists())
        self.assertEqual(list(self.orca.glob("legion-backup-*")), [])

    def test_install_update_and_preserve_drift(self):
        self.build(pessoa="Primeiro")
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        previous = self.soul.read_bytes()
        self.assertIn(b"Primeiro", previous)
        self.build(pessoa="Segundo")
        updated = self.run_install(confirmation="APLICAR\n")
        self.assert_installed(updated)
        self.assertIn("atualização de cadastro com arquivos gerenciados", updated.stdout)
        self.assertNotIn("Perfis com arquivos locais preservados", updated.stdout)
        self.assertIn(b"Segundo", self.soul.read_bytes())
        backups = list(self.orca.glob(f"legion-backup-*/bots/{self.bot.name}/SOUL.md"))
        self.assertEqual([item.read_bytes() for item in backups], [previous])
        self.soul.write_bytes(b"Minha Alma")
        self.build(pessoa="Terceiro")
        preview = self.run_install(confirmation="\nAPLICAR\n")
        self.assertEqual(preview.returncode, 0, preview.stderr)
        self.assertIn("SOUL.md | preservar", preview.stdout)
        self.assertEqual(self.soul.read_bytes(), b"Minha Alma")
        self.assert_original_registry()

    def test_bot_cannot_be_reassigned_by_applying_another_team_package(self):
        self.build("Atlas")
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        original = self.soul.read_bytes()
        state = self.state.read_bytes()
        backups = set(self.orca.glob("legion-backup-*"))
        for group, workspace in (("Boreal", "~/codigo"), ("Atlas", "~/outro")):
            self.build(group, workspace=workspace)
            denied = self.run_install(confirmation="APLICAR\n")
            self.assertEqual(denied.returncode, 0, denied.stderr)
            self.assertIn("REATRIBUIR", denied.stdout)
            self.assertEqual(self.soul.read_bytes(), original)
            self.assertEqual(self.state.read_bytes(), state)
            self.assertEqual(set(self.orca.glob("legion-backup-*")), backups)
        self.build("Boreal")
        self.assert_installed(self.run_install(confirmation="REATRIBUIR\nAPLICAR\n"))
        self.assertIn(b"Boreal", self.soul.read_bytes())
        self.assertEqual(json.loads(self.state.read_bytes())["equipes"][REGISTRY["id"]]["grupo"], "boreal")
        self.assertIn("Nenhuma alteração", self.run_install().stdout)
        self.assert_original_registry()

    def test_legacy_bot_needs_explicit_adoption_on_change(self):
        self.build("Atlas")
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        state = json.loads(self.state.read_bytes())
        previous = json.dumps({"versao": 1, "perfis": state["perfis"]}).encode()
        self.state.write_bytes(previous)
        self.assertIn("Nenhuma alteração", self.run_install().stdout)
        self.build("Atlas", pessoa="Nova pessoa")
        denied = self.run_install(confirmation="APLICAR\n")
        self.assertIn("VINCULAR", denied.stdout)
        self.assertNotIn(b"Nova pessoa", self.soul.read_bytes())
        self.assertEqual(self.state.read_bytes(), previous)
        self.assert_installed(self.run_install(confirmation="VINCULAR\nAPLICAR\n"))
        self.assertEqual(json.loads(self.state.read_bytes())["versao"], 2)
        self.assertIn(previous, [p.read_bytes() for p in self.orca.glob("legion-backup-*/estado-anterior.json")])
        self.assertIn(b"Nova pessoa", self.soul.read_bytes())

    def test_team_transfer_and_migration_restore_previous_state_on_publication_failure(self):
        self.build("Atlas")
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        original = self.soul.read_bytes()
        self.build("Boreal")
        module = self.load_installer()
        publish = module.publish

        def fail_state(source_fd, source, target_fd, target):
            if target == Path(module.STATE) and str(source).endswith(".tmp"):
                raise OSError("simulated state publication failure")
            publish(source_fd, source, target_fd, target)

        for token in ("REATRIBUIR", "VINCULAR"):
            with self.subTest(token=token):
                if token == "VINCULAR":
                    hashes = json.loads(self.state.read_bytes())["perfis"]
                    self.state.write_text(json.dumps({"versao": 1, "perfis": hashes}), encoding="utf-8")
                previous = self.state.read_bytes()
                answers = iter([token, "APLICAR"])
                with patch.object(module, "publish", side_effect=fail_state):
                    with self.assertRaisesRegex(module.InstallError, "Alterações revertidas"):
                        self.run_in_process(module, lambda _: next(answers))
                self.assertEqual(self.state.read_bytes(), previous)
                self.assertEqual(self.soul.read_bytes(), original)
                self.assert_original_registry()

    def test_existing_conflict_requires_explicit_individual_replacement(self):
        self.build()
        self.soul.write_bytes(b"Alma anterior")
        sibling = self.bot / "skills" / "legion-orchestrator" / "SKILL.md"
        sibling.parent.mkdir(parents=True)
        sibling.write_bytes(b"Skill anterior")
        first = self.run_install(confirmation="\nAPLICAR\n")
        self.assert_installed(first)
        self.assertIn(f"{ROLE} (2)", first.stdout)
        self.assertIn(f"Identidade (SOUL.md) divergente em {ROLE}", first.stdout)
        self.assertIn("legion.pyz --extrair PASTA", first.stdout)
        self.assertIn("Enter nesta etapa mantém todos os arquivos divergentes", first.stdout)
        self.assertIn(f"{ROLE} · Arquivos locais mantidos 2, incluindo a identidade (SOUL.md)", first.stdout)
        self.assertEqual(self.soul.read_bytes(), b"Alma anterior")
        backups_before = set(self.orca.glob("legion-backup-*"))
        rerun = self.run_install(confirmation="\n")
        self.assertEqual(rerun.returncode, 0, rerun.stderr)
        self.assertIn("Nenhuma alteração aplicada", rerun.stdout)
        self.assertIn(f"{ROLE} · Arquivos locais mantidos 2, incluindo a identidade (SOUL.md)", rerun.stdout)
        self.assertEqual(set(self.orca.glob("legion-backup-*")), backups_before)
        rejected = self.run_install(confirmation="1\nAPLICAR\n")
        self.assertIn("Nenhuma alteração aplicada", rejected.stdout)
        self.assertEqual(set(self.orca.glob("legion-backup-*")), backups_before)
        confirmed = self.run_install(confirmation="1\nSUBSTITUIR\nAPLICAR\n")
        self.assert_installed(confirmed)
        outcome = confirmed.stdout.split("gravados e conferidos.", 1)[1]
        self.assertIn(f"{ROLE} · Arquivos locais mantidos 1", outcome)
        self.assertNotIn("incluindo a identidade", outcome)
        self.assertTrue(self.soul.read_bytes().startswith(b"# Lead"))
        self.assertEqual(sibling.read_bytes(), b"Skill anterior")
        backup = list(self.orca.glob(f"legion-backup-*/bots/{self.bot.name}/SOUL.md"))
        self.assertEqual([item.read_bytes() for item in backup], [b"Alma anterior"])
        self.assert_original_registry()

    def test_first_team_preview_lists_every_native_identity_before_the_prompt(self):
        roles = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))["bots"]
        request = self.request()
        self.soul.write_text("Identidade nativa", encoding="utf-8")
        for bot in roles:
            role = bot["chave"]
            if role == ROLE:
                continue
            folder = self.registry / role
            folder.mkdir()
            entry = {"id": "local-" + role, "name": bot["nome"], "agent": bot["agente"]}
            (folder / "bot.json").write_text(json.dumps(entry), encoding="utf-8")
            (folder / "SOUL.md").write_text("Identidade nativa", encoding="utf-8")
            request["bindings"][role] = entry
        package = self.generate(request)
        self.assertEqual(package.returncode, 0, package.stderr)
        self.package.write_bytes(package.stdout)
        preview = self.run_install(confirmation="\n\n")
        self.assertEqual(preview.returncode, 0, preview.stderr)
        before, prompt, _ = preview.stdout.partition("Para substituir, digite")
        self.assertTrue(prompt)
        self.assertIn(f"Divergências {len(roles)} ·", before)
        self.assertIn("Enter nesta etapa mantém", before)
        self.assertIn("Identidade (SOUL.md) divergente em " + ", ".join(b["chave"] for b in roles), before)
        self.assertFalse(self.state.exists())

    def test_preview_distinguishes_management_by_role_and_bot_id(self):
        self.build()
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        self.soul.write_bytes(b"Alma local editada")

        planner = self.registry / "planner"
        planner.mkdir()
        entry = {"id": "planner-novo", "name": "Planner", "agent": "codex"}
        (planner / "bot.json").write_text(json.dumps(entry), encoding="utf-8")
        (planner / "SOUL.md").write_bytes(b"Alma nativa")
        state = json.loads(self.state.read_bytes())
        state["perfis"]["planner"] = {"planner-antigo": {"SOUL.md": "hash do cadastro anterior"}}
        self.state.write_text(json.dumps(state), encoding="utf-8")

        request = self.request()
        request["bindings"]["planner"] = entry
        package = self.generate(request)
        self.assertEqual(package.returncode, 0, package.stderr)
        self.package.write_bytes(package.stdout)
        preview = self.run_install(confirmation="\n\n")
        self.assertEqual(preview.returncode, 0, preview.stderr)
        roles = {line.split(" → ", 1)[0]: line for line in preview.stdout.splitlines() if " → " in line}
        self.assertIn("atualização de cadastro com arquivos gerenciados", roles[ROLE])
        self.assertIn("primeira aplicação gerenciada", roles["planner"])
        self.assertIn("Divergências 2", preview.stdout)
        self.assertRegex(preview.stdout, r"Divergências por papel · .*orchestrator \(1\).*planner \(1\)")
        self.assertIn("Instalação cancelada", preview.stdout)
        self.assertEqual(self.soul.read_bytes(), b"Alma local editada")
        self.assertEqual((planner / "SOUL.md").read_bytes(), b"Alma nativa")
        self.assertEqual(json.loads(self.state.read_bytes()), state)

    def test_changed_registry_and_symlink_abort_before_writes(self):
        self.build()
        self.metadata.write_text(json.dumps(dict(REGISTRY, name="Renomeado")), encoding="utf-8")
        result = self.run_install(confirmation="APLICAR\n")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Cadastro duplicado ou alterado", result.stderr)
        self.metadata.write_text(json.dumps(REGISTRY), encoding="utf-8")
        elsewhere = self.home / "externo"
        elsewhere.mkdir()
        (self.bot / "skills").symlink_to(elsewhere)
        result = self.run_install(confirmation="APLICAR\n")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.soul.exists())
        self.assertFalse(self.state.exists())
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_second_installer_refuses_to_run(self):
        self.build()
        fd = os.open(self.orca, os.O_RDONLY | os.O_DIRECTORY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = self.run_install(confirmation="APLICAR\n")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("outro instalador Legion", result.stderr)
        finally:
            os.close(fd)
        self.assertFalse(self.soul.exists())

    def load_installer(self):
        spec = spec_from_file_location("legion_instalacao_test", ROOT / "plugin" / "instalacao.py")
        module = module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def run_in_process(self, module, answer):
        with redirect_stdout(StringIO()), patch.dict(os.environ, self.env), patch.object(sys, "argv", [str(self.package)]):
            with patch("builtins.input", side_effect=answer):
                module.main()

    def test_detects_drift_after_preview(self):
        self.build()
        module = self.load_installer()

        def answer(_):
            self.soul.write_bytes(b"Concorrente")
            return "APLICAR"

        with self.assertRaisesRegex(module.InstallError, "mudou desde a prévia"):
            self.run_in_process(module, answer)
        self.assertEqual(self.soul.read_bytes(), b"Concorrente")
        self.assertFalse(self.state.exists())

    def test_partial_failure_rolls_back_prior_writes(self):
        self.build()
        module = self.load_installer()
        original_put = module.put_file

        def fail_during_apply(parent, path, expected, content, mode, created, applied, **recovery):
            if applied:
                raise OSError("falha simulada")
            original_put(parent, path, expected, content, mode, created, applied, **recovery)

        with patch.object(module, "put_file", side_effect=fail_during_apply):
            with self.assertRaisesRegex(module.InstallError, "Alterações revertidas"):
                self.run_in_process(module, lambda _: "APLICAR")
        self.assertFalse(self.soul.exists())
        self.assertFalse(self.state.exists())
        self.assertEqual(len(list(self.orca.glob("legion-backup-*/mudancas.json"))), 1)
        self.assert_original_registry()

    def test_concurrent_replace_right_before_install_rename_is_preserved(self):
        self.build(pessoa="Antes")
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        prior_state = self.state.read_bytes()
        self.build(pessoa="Depois")
        module = self.load_installer()
        original_rename = module.os.rename
        external = self.bot / "externo.tmp"
        external.write_bytes(b"Gravacao externa na instalacao")

        def rename_with_concurrent_save(src, dst, **fds):
            if src == Path("SOUL.md"):
                os.replace(external, self.soul)
            original_rename(src, dst, **fds)

        with patch.object(module.os, "rename", side_effect=rename_with_concurrent_save):
            with self.assertRaisesRegex(module.InstallError, "destino mudou durante a operação"):
                self.run_in_process(module, lambda _: "APLICAR")
        self.assertEqual(self.soul.read_bytes(), b"Gravacao externa na instalacao")
        self.assertEqual(self.state.read_bytes(), prior_state)
        saved = list(self.orca.glob(f"legion-backup-*/deslocados/aplicacao/bots/{self.bot.name}/SOUL.md"))
        self.assertEqual([item.read_bytes() for item in saved], [self.soul.read_bytes()])

    def test_concurrent_write_right_before_rollback_rename_is_preserved(self):
        self.build()
        module = self.load_installer()
        original_put = module.put_file
        original_rename = module.os.rename

        def fail_during_apply(parent, path, expected, content, mode, created, applied, **recovery):
            if applied:
                raise OSError("falha simulada")
            original_put(parent, path, expected, content, mode, created, applied, **recovery)

        def rename_with_concurrent_save(src, dst, **fds):
            if src == Path("SOUL.md"):
                self.soul.write_bytes(b"Gravacao externa na reversao")
            original_rename(src, dst, **fds)

        with patch.object(module, "put_file", side_effect=fail_during_apply):
            with patch.object(module.os, "rename", side_effect=rename_with_concurrent_save):
                with self.assertRaisesRegex(module.InstallError, "Confira o backup"):
                    self.run_in_process(module, lambda _: "APLICAR")
        self.assertEqual(self.soul.read_bytes(), b"Gravacao externa na reversao")
        self.assertFalse(self.state.exists())
        saved = list(self.orca.glob(f"legion-backup-*/deslocados/reversao/bots/{self.bot.name}/SOUL.md"))
        self.assertEqual([item.read_bytes() for item in saved], [self.soul.read_bytes()])

    def test_concurrent_creation_after_capture_does_not_overwrite_either_version(self):
        self.build(pessoa="Antes")
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        initial = self.soul.read_bytes()
        self.build(pessoa="Depois")
        module = self.load_installer()
        original_publish = module.publish
        bot_inode = self.bot.stat().st_ino

        def create_between_move_and_publish(source_fd, source, target_fd, target):
            if target == Path("SOUL.md") and os.fstat(target_fd).st_ino == bot_inode and str(source).startswith(".legion-"):
                with self.soul.open("xb") as concurrent:
                    concurrent.write(b"Nova gravacao externa")
            original_publish(source_fd, source, target_fd, target)

        with patch.object(module, "publish", side_effect=create_between_move_and_publish):
            with self.assertRaisesRegex(module.InstallError, "Confira o backup"):
                self.run_in_process(module, lambda _: "APLICAR")
        self.assertEqual(self.soul.read_bytes(), b"Nova gravacao externa")
        saved = list(self.orca.glob(f"legion-backup-*/deslocados/aplicacao/bots/{self.bot.name}/SOUL.md"))
        self.assertEqual([item.read_bytes() for item in saved], [initial])

    def test_rollback_restores_displaced_inode(self):
        self.build(pessoa="Antes")
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        original_inode = self.soul.stat().st_ino
        self.build(pessoa="Depois")
        module = self.load_installer()
        original_put = module.put_file

        with self.soul.open("r+b") as external:
            def write_displaced_and_fail(parent, path, expected, content, mode, created, applied, **recovery):
                if path == Path(module.STATE):
                    external.seek(0)
                    external.write(b"Gravacao no inode deslocado")
                    external.truncate()
                    external.flush()
                    raise OSError("falha simulada")
                original_put(parent, path, expected, content, mode, created, applied, **recovery)

            with patch.object(module, "put_file", side_effect=write_displaced_and_fail):
                with self.assertRaisesRegex(module.InstallError, "Alterações revertidas"):
                    self.run_in_process(module, lambda _: "APLICAR")
        self.assertEqual(self.soul.read_bytes(), b"Gravacao no inode deslocado")
        self.assertEqual(self.soul.stat().st_ino, original_inode)

    def test_abrupt_exit_after_rename_leaves_recovery_files(self):
        self.build(pessoa="Antes")
        self.assert_installed(self.run_install(confirmation="APLICAR\n"))
        before = self.soul.read_bytes()
        state = self.state.read_bytes()
        self.build(pessoa="Depois")
        command = """
import importlib.util
import os
from pathlib import Path
import sys

module_path, package = sys.argv[1:]
spec = importlib.util.spec_from_file_location("legion_fault", module_path)
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)
rename = os.rename

def abort_after_capture(source, destination, **fds):
    rename(source, destination, **fds)
    if source == Path("SOUL.md"):
        os._exit(37)

os.rename = abort_after_capture
sys.argv = [package]
installer.main()
"""
        result = subprocess.run(
            [sys.executable, "-I", "-B", "-c", command, str(ROOT / "plugin" / "instalacao.py"), str(self.package)],
            cwd=self.home, env=self.env, input="APLICAR\n", capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(result.returncode, 37, result.stderr)
        self.assertIn("Backup local", result.stdout)
        recovery = list(self.orca.glob(f"legion-backup-*/deslocados/aplicacao/bots/{self.bot.name}/SOUL.md"))
        preview = list(self.orca.glob(f"legion-backup-*/bots/{self.bot.name}/SOUL.md"))
        self.assertEqual([item.read_bytes() for item in recovery], [before])
        self.assertEqual([item.read_bytes() for item in preview], [before])
        self.assertFalse(self.soul.exists())
        self.assertEqual(self.state.read_bytes(), state)


if __name__ == "__main__":
    unittest.main()
