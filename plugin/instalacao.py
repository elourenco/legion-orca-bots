"""Prévia e instalação offline dos perfis Legion selecionados."""

import argparse
from collections import Counter
from contextlib import ExitStack, contextmanager, nullcontext
from dataclasses import dataclass
from hashlib import sha256
from hmac import compare_digest
import json
import os
import re
from pathlib import Path
import stat
import sqlite3
import sys
from typing import Optional
from uuid import uuid4
from zipfile import ZipFile


STATE = "legion-managed.json"
SOUL = Path("SOUL.md")
MAX_FILE = 16 * 1024 * 1024
MAX_PREVIEW_TEXT = 256 * 1024
LEGACY_GIT_SKILL_HASH = "febca77b0856259ac8cd27ef463924018997b3b30fa244c4723e4badcc45bc12"


class InstallError(Exception):
    pass


@dataclass(frozen=True)
class Snapshot:
    identity: tuple
    mode: int
    changed: tuple
    content: bytes


@dataclass(frozen=True)
class Target:
    directory: str
    identity: tuple
    registry: Snapshot


@dataclass(frozen=True)
class Change:
    role: str
    path: Path
    before: Optional[Snapshot]
    content: bytes
    status: str
    # Parte do arquivo escrita pelo Legion, quando o bot acrescentou anotações próprias depois dela.
    own: Optional[bytes] = None


@dataclass(frozen=True)
class Applied:
    parent: int
    path: Path
    before: Optional[Snapshot]
    installed: Snapshot
    recovery_path: Path


def identity(info):
    return info.st_dev, info.st_ino


def stamp(info):
    return info.st_mtime_ns, info.st_ctime_ns, info.st_size


def digest(content):
    return sha256(content).hexdigest()


def matches_after_move(actual, expected):
    # Mover ou vincular um inode pode mudar seu ctime.
    if actual is None or expected is None:
        return actual is expected
    return (
        actual.identity == expected.identity
        and actual.mode == expected.mode
        and actual.changed[0] == expected.changed[0]
        and actual.content == expected.content
    )


@contextmanager
def directory(parent, path, create=False):
    fd = os.dup(parent)
    try:
        for name in path.parts:
            try:
                child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            except FileNotFoundError:
                if not create:
                    raise
                os.mkdir(name, 0o700, dir_fd=fd)
                os.fsync(fd)
                child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


def get_file(parent, path):
    try:
        with directory(parent, path.parent) as fd:
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            with os.fdopen(os.open(path.name, flags, dir_fd=fd), "rb") as stream:
                before = os.fstat(stream.fileno())
                if not stat.S_ISREG(before.st_mode) or before.st_size > MAX_FILE:
                    raise InstallError(f"Arquivo incompatível em {path}.")
                content = stream.read(MAX_FILE + 1)
                if len(content) > MAX_FILE or stamp(before) != stamp(os.fstat(stream.fileno())):
                    raise InstallError(f"Arquivo alterado durante leitura em {path}.")
                return Snapshot(identity(before), stat.S_IMODE(before.st_mode), stamp(before), content)
    except FileNotFoundError:
        return None


def version(snapshot):
    if snapshot is None:
        return None
    return {
        "identity": snapshot.identity,
        "mode": snapshot.mode,
        "stamp": snapshot.changed,
        "hash": digest(snapshot.content),
    }


def find_targets(bots, profiles):
    roles = {profile["id"]: role for role, profile in profiles.items()}
    targets = {}
    for name in sorted(os.listdir(bots)):
        info = os.stat(name, dir_fd=bots, follow_symlinks=False)
        if not stat.S_ISDIR(info.st_mode):
            continue
        with directory(bots, Path(name)) as folder:
            registry_path = Path("bot.json")
            try:
                record = get_file(folder, registry_path)
                data = json.loads(record.content) if record else None
            except (OSError, ValueError, InstallError):
                continue
            if not isinstance(data, dict) or not isinstance(data.get("id"), str):
                continue
            role = roles.get(data["id"])
            if role is None:
                continue
            if role in targets or any(data.get(key) != profiles[role][key] for key in ("name", "agent")):
                raise InstallError(f"Cadastro duplicado ou alterado para {role}. Gere o instalador novamente.")
            targets[role] = Target(name, identity(os.fstat(folder)), record)
    missing = profiles.keys() - targets.keys()
    if missing:
        raise InstallError(f"Cadastro ausente ou vinculado por link em {', '.join(sorted(missing))}. Confira no Orca.")
    return targets


def read_state(orca):
    before = get_file(orca, Path(STATE))
    if before is None:
        return before, {}, {}
    try:
        state = json.loads(before.content)
        profiles = state["perfis"]
        if state["versao"] in (1, 2) and isinstance(profiles, dict):
            for by_id in profiles.values():
                if not isinstance(by_id, dict) or not all(isinstance(files, dict) for files in by_id.values()):
                    raise ValueError
            teams = state["equipes"] if state["versao"] == 2 else {}
            if not isinstance(teams, dict):
                raise ValueError
            for team in teams.values():
                if not isinstance(team, dict) or not all(
                    isinstance(team.get(key), str) and team[key].strip() for key in ("grupo", "workspace")
                ):
                    raise ValueError
            return before, profiles, teams
    except (ValueError, TypeError, KeyError):
        pass
    raise InstallError("Registro Legion incompatível. Confira ~/.orca/legion-managed.json antes de reinstalar.")


def default_identity(name):
    return f"# {name}\n\nDescribe {name} here: what it is for, how it talks, and what it must never do.\n".encode()


def bot_notes(before, known):
    # O Orca orienta o bot a anotar na SOUL.md como ele trabalha. Seções acrescentadas depois do texto que
    # o Legion instalou são do bot: elas não desfazem a ativação e continuam no arquivo nas próximas.
    for match in re.finditer(rb"\n\n(?=## )", before):
        if digest(before[:match.start()] + b"\n") == known:
            return before[match.start():]
    return b""


def managed_digest(change):
    return digest(change.content if change.own is None else change.own)


def plan(folders, profiles, state, content):
    changes = []
    for role, profile in profiles.items():
        known = state.get(role, {}).get(profile["id"], {})
        for name in profile["files"]:
            before = get_file(folders[role], Path(name))
            data = content[(role, name)]
            own = None
            if name.startswith("skills/legion-git-specialist/") and before is None:
                legacy = name.replace("skills/legion-git-specialist/", "skills/legion-pull-request/", 1)
                old = get_file(folders[role], Path(legacy))
                if old and digest(old.content) != known.get(legacy) and digest(old.content) != LEGACY_GIT_SKILL_HASH:
                    # Preserve custom text and resources when the new canonical path is first installed.
                    own, data = data, old.content
            if name == "SOUL.md" and "legion-domain.json" in profile["files"] and before and before.content != data:
                notes = bot_notes(before.content, known.get(name))
                if notes:
                    own, data = data, data.rstrip() + notes
            if name.startswith("skills/legion-pull-request/") and before and before.content != data and digest(before.content) != known.get(name):
                # Keep the old custom file as well; workers resolve both names to one canonical selection.
                own, data = data, before.content
            if before is None:
                status = "criar"
            elif before.content == data:
                status = "igual"
            elif (name == "SOUL.md" and "legion-domain.json" in profile["files"] and
                  not known and before.content == default_identity(profile["name"])):
                status = "atualizar"
            elif own is not None or digest(before.content) == known.get(name):
                status = "atualizar"
            else:
                status = "preservar"
            changes.append(Change(role, Path(name), before, data, status, own))
    return changes


def publish(source_fd, source, target_fd, target):
    os.link(source, target, src_dir_fd=source_fd, dst_dir_fd=target_fd, follow_symlinks=False)


@contextmanager
def capture_current(folder, name, expected, backup, recovery_path):
    # O rename mantém o inode deslocado, inclusive para gravações por um descritor já aberto.
    with directory(backup, recovery_path.parent, create=True) as archive:
        if get_file(folder, name) != expected:
            raise InstallError(f"O destino mudou antes de gravar {name}.")
        try:
            os.rename(name, recovery_path.name, src_dir_fd=folder, dst_dir_fd=archive)
            os.fsync(archive)
            os.fsync(folder)
            moved = get_file(archive, Path(recovery_path.name))
            if not matches_after_move(moved, expected):
                raise InstallError(f"O destino mudou durante a operação em {name}. Confira deslocados/ no backup.")
            yield
        except BaseException:
            try:
                publish(archive, recovery_path.name, folder, name)
            except (FileExistsError, FileNotFoundError):
                pass
            except OSError as exc:
                raise InstallError(f"Confira em deslocados/ no backup a versão de {name} para recuperação.") from exc
            else:
                os.fsync(folder)
            raise


def put_file(parent, path, expected, content, mode, create, applied, *, backup=None, recovery_path=None):
    with directory(parent, path.parent, create) as folder:
        if applied is not None and os.fstat(folder).st_dev != os.fstat(backup).st_dev:
            raise InstallError(f"O backup e o destino de {path} precisam estar no mesmo sistema de arquivos.")
        temporary = f".legion-{uuid4().hex}.tmp"
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
        fd = os.open(temporary, flags, 0o600, dir_fd=folder)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(content)
                stream.flush()
                os.fchmod(stream.fileno(), mode)
                os.fsync(stream.fileno())
                info = os.fstat(stream.fileno())
                installed = Snapshot(identity(info), stat.S_IMODE(info.st_mode), stamp(info), content)
            name = Path(path.name)
            capture = (
                capture_current(folder, name, expected, backup, Path("deslocados/aplicacao") / recovery_path)
                if expected is not None else nullcontext()
            )
            with capture:
                if applied is not None:
                    applied.append(Applied(parent, path, expected, installed, recovery_path))
                publish(folder, temporary, folder, name)
            if not matches_after_move(get_file(folder, name), installed):
                raise InstallError(f"Falha ao conferir a gravação em {path}.")
        finally:
            try:
                os.unlink(temporary, dir_fd=folder)
            except FileNotFoundError:
                pass
            os.fsync(folder)


def rollback(applied, backup):
    pending = []
    for item in reversed(applied):
        path = item.path
        try:
            actual = get_file(item.parent, path)
            if matches_after_move(actual, item.before):
                continue
            if not matches_after_move(actual, item.installed):
                raise InstallError("O destino mudou durante a recuperação.")
            with directory(item.parent, path.parent) as folder:
                name = Path(path.name)
                retained = Path("deslocados/reversao") / item.recovery_path
                with capture_current(folder, name, actual, backup, retained):
                    if item.before is not None:
                        original = Path("deslocados/aplicacao") / item.recovery_path
                        with directory(backup, original.parent) as archive:
                            info = os.stat(original.name, dir_fd=archive, follow_symlinks=False)
                            if identity(info) != item.before.identity:
                                raise InstallError("O arquivo deslocado mudou no backup.")
                            publish(archive, original.name, folder, name)
                            os.fsync(folder)
        except (OSError, InstallError):
            pending.append(str(path))
    return pending


def create_backup(orca, targets, selected, previous_state):
    name = f"legion-backup-{uuid4().hex}"
    os.mkdir(name, 0o700, dir_fd=orca)
    os.fsync(orca)
    with directory(orca, Path(name)) as backup:
        records = []
        staged = [(Path("estado-anterior.json"), previous_state)]
        for change in selected:
            path = Path(targets[change.role].directory) / change.path
            records.append({
                "arquivo": path.as_posix(),
                "antes": digest(change.before.content) if change.before else None,
                "depois": digest(change.content),
                "modo": change.before.mode if change.before else None,
            })
            staged.append((Path("bots") / path, change.before))
        for path, before in staged:
            if before is not None:
                put_file(backup, path, None, before.content, 0o600, True, None)
        journal = {
            "estado_anterior": previous_state is not None,
            "arquivos": records,
            "versoes_deslocadas": ["deslocados/aplicacao", "deslocados/reversao"],
        }
        put_file(backup, Path("mudancas.json"), None, json.dumps(journal, indent=2).encode(), 0o600, False, None)
    return name


def select(changes):
    conflicts = {}
    safe = []
    for change in changes:
        if change.status == "igual":
            continue
        suffix = ""
        if change.status == "preservar":
            number = len(conflicts) + 1
            conflicts[number] = change
            suffix = f" [{number}]"
        else:
            safe.append(change)
        print(f"{change.role}/{change.path} | {change.status}{suffix}")
    counts = Counter(change.status for change in changes)
    print(f"Prévia · Criar {counts['criar']} · Atualizar {counts['atualizar']} · "
          f"Divergências {counts['preservar']} · Sem mudanças {counts['igual']}")
    if conflicts:
        by_role = Counter(change.role for change in conflicts.values())
        print("Divergências por papel · " + ", ".join(f"{role} ({count})" for role, count in by_role.items()) + ".")
        souls = [change.role for change in conflicts.values() if change.path == SOUL]
        if souls:
            print("Identidade (SOUL.md) divergente em " + ", ".join(souls) + ".")
            print("Preservar a identidade local deixa a SOUL.md proposta pelo Legion fora da instalação.")
        print("Para comparar sem instalar, execute python3 legion.pyz --extrair PASTA (use um destino novo). "
              "Compare PASTA/<papel> com a pasta do bot indicada acima.")
        print("Enter nesta etapa mantém todos os arquivos divergentes, inclusive SOUL.md. "
              "Os arquivos novos e as atualizações gerenciadas ainda precisarão de APLICAR.")
        raw = input("Para substituir, digite os números separados por espaço. Para preservar, pressione Enter. ").strip()
        if raw:
            try:
                numbers = list(dict.fromkeys(map(int, raw.split())))
                replacements = [conflicts[number] for number in numbers]
            except (ValueError, KeyError):
                raise InstallError("Seleção inválida.")
            for change in replacements:
                print(f"Substituir com backup {change.role}/{change.path}")
            if input("Digite SUBSTITUIR para confirmar esses arquivos. ").strip() != "SUBSTITUIR":
                return None
            safe.extend(replacements)
            for number in numbers:
                del conflicts[number]
    return safe, tuple(conflicts.values())


def report_preserved(preserved):
    if not preserved:
        return
    print("Perfis com arquivos locais preservados")
    by_role = Counter(change.role for change in preserved)
    souls = {change.role for change in preserved if change.path == SOUL}
    for role, count in by_role.items():
        details = ", incluindo a identidade (SOUL.md)" if role in souls else ""
        print(f"{role} · Arquivos locais mantidos {count}{details}.")


def team_identity(context):
    team = {
        "grupo": context["grupo"].strip().lower(),
        "workspace": os.path.normpath(context["workspace"]),
    }
    if "dominio" in context:
        team["dominio"] = context["dominio"]
    return team


def team_changes(selected, profiles, state, teams, destination):
    # A hash proves which file was installed, not which team may replace it.
    managed = {bot_id for by_id in state.values() for bot_id in by_id}
    transfers = []
    legacy = []
    for role in dict.fromkeys(change.role for change in selected):
        profile = profiles[role]
        bot_id = profile["id"]
        owner = teams.get(bot_id)
        if owner is not None and owner != destination:
            transfers.append(f"{profile['name']} ({role}) · {owner['grupo']} em {owner['workspace']}")
        elif owner is None and bot_id in managed:
            legacy.append(f"{profile['name']} ({role})")
    return transfers, legacy


def confirm_team(selected, profiles, state, teams, destination):
    transfers, legacy = team_changes(selected, profiles, state, teams, destination)
    if not transfers and not legacy:
        return True
    if transfers:
        print("Bots gerenciados por outra equipe")
        print(*transfers, sep="\n")
    if legacy:
        print("Bots com registro anterior sem equipe identificada")
        print(*legacy, sep="\n")
    print(f"Equipe de destino · {destination['grupo']} em {destination['workspace']}")
    token = "REATRIBUIR" if transfers else "VINCULAR"
    return input(f"Digite {token} para associar esses bots à equipe de destino. Enter cancela. ").strip() == token


def preview_text(content):
    if content is None or len(content) > MAX_PREVIEW_TEXT:
        return None
    return content.decode("utf-8", errors="replace")


def domain_preview(previous, state, teams, destination, changes, targets, profiles, text=False):
    fingerprints = {
        "state": version(previous),
        "destination": destination,
        "targets": {role: [target.directory, target.identity, version(target.registry)]
                    for role, target in targets.items()},
        "changes": [(change.role, change.path.as_posix(), change.status, version(change.before), digest(change.content))
                    for change in changes],
    }
    preview_hash = digest(json.dumps(fingerprints, sort_keys=True, separators=(",", ":")).encode())
    statuses = {"criar": "create", "atualizar": "update", "igual": "same", "preservar": "conflict"}
    rows = []
    for change in changes:
        row = {"path": change.path.as_posix(), "status": statuses[change.status],
               "beforeHash": digest(change.before.content) if change.before else None, "afterHash": digest(change.content)}
        if text and change.path == SOUL:
            row["beforeText"] = preview_text(change.before.content) if change.before else ""
            row["afterText"] = preview_text(change.content)
        rows.append(row)
    transfers, legacy = team_changes(changes, profiles, state, teams, destination)
    return {
        "status": "offline",
        "hash": preview_hash,
        "changes": rows,
        "requiresRebind": bool(transfers or legacy),
        "requiresReplacements": [change.path.as_posix() for change in changes if change.status == "preservar"],
    }


def only_revision_changed(change):
    # Editar a equipe sobe o número da revisão. Com identidade e skill iguais, o bot não precisa de nova ativação.
    if change.path.as_posix() != "legion-domain.json" or change.status != "atualizar":
        return False
    try:
        installed, proposed = json.loads(change.before.content), json.loads(change.content)
        older = installed.pop("bootstrapRevision") <= proposed.pop("bootstrapRevision")
    except (ValueError, TypeError, KeyError, AttributeError):
        return False
    return older and installed == proposed


def installed_now(change, known):
    if change.status == "igual":
        return known.get(str(change.path)) == managed_digest(change)
    if only_revision_changed(change):
        current = change.before.content
    else:
        return False
    return known.get(str(change.path)) == digest(current)


def offline_selection(preview, expected_hash, replacements, rebind, changes):
    if len(expected_hash) != 64 or not expected_hash.isascii() or not compare_digest(preview["hash"], expected_hash):
        raise InstallError("A prévia mudou. Gere outra confirmação antes de aplicar.")
    conflicts = set(preview["requiresReplacements"])
    if set(replacements) != conflicts:
        raise InstallError("Confirme cada caminho divergente com --substituir CAMINHO após comparar a proposta.")
    if preview["requiresRebind"] and not rebind:
        raise InstallError("Confirme a transferência do vínculo com --reatribuir após revisar o domínio.")
    return [change for change in changes if change.status != "igual"], ()


PENDING = Path("legion-activation.pending")


def intent(targets, destination, changes, previous):
    return {
        "target": {role: [t.directory, list(t.identity), digest(t.registry.content)] for role, t in targets.items()},
        "destination": destination,
        "state": digest(previous.content) if previous else None,
        "files": {str(c.path): [digest(c.before.content) if c.before else None, digest(c.content)]
                  for c in changes},
    }


def recover(orca, targets, destination, changes, previous, state, teams, profiles):
    pending = get_file(orca, PENDING)
    if not pending:
        return
    record = json.loads(pending.content)
    current = intent(targets, destination, changes, previous)
    if any(current[k] != record[k] for k in ("target", "destination")) or current["files"].keys() != record["files"].keys():
        raise InstallError("Ativação anterior pendente. Confira o backup antes de continuar.")
    bot = profiles["orchestrator"]["id"]
    committed = teams.get(bot) == destination
    for name, (actual, desired) in current["files"].items():
        before, after = record["files"][name]
        if desired == after and actual is None and before:
            backup = record["backup"]
            if Path(backup).name != backup or not backup.startswith("legion-backup-"):
                raise InstallError("Backup incompatível.")
            moved = Path(backup) / "deslocados/aplicacao/bots" / targets["orchestrator"].directory / name
            original = get_file(orca, moved)
            if original and digest(original.content) == before:
                committed = False
                continue
        if desired != after or actual not in (before, after):
            raise InstallError("Conteúdo divergente. Confira o backup da ativação interrompida.")
        committed &= actual == after and state.get("orchestrator", {}).get(bot, {}).get(name) == after
    if not committed and current["state"] is None and record["state"]:
        # A crash may leave the old registry in the backup between rename and link.
        backup = record["backup"]
        if Path(backup).name != backup or not backup.startswith("legion-backup-"):
            raise InstallError("Backup incompatível.")
        with directory(orca, Path(backup) / "deslocados/aplicacao") as archive:
            original = get_file(archive, Path(STATE))
            if original and digest(original.content) == record["state"]:
                publish(archive, STATE, orca, STATE)
                os.fsync(orca)
                raise InstallError("Registro recuperado. Confira a prévia e retome a ativação.")
    if not committed and current["state"] != record["state"]:
        raise InstallError("Registro alterado durante a ativação. Confira o backup.")
    return record


def clear_pending(orca):
    os.unlink(PENDING, dir_fd=orca)
    os.fsync(orca)


def registry_root():
    home = Path.home()
    data = os.environ.get("ORCA_E2E_USER_DATA_DIR")
    worker_data = os.environ.get("ORCA_USER_DATA_PATH")
    if not data:
        if home.name == "home" and worker_data == str(home.parent / "data"):
            return home.parent, "data"
        return home, ".orca"
    if ((worker_data and worker_data != data) or os.environ.get("ORCA_E2E_HOME_DIR") != str(home) or home.name != "home"
            or data != str(home.parent / "data")):
        raise InstallError("Perfil isolado do Orca incompatível.")
    return home.parent, "data"


def apply(home, orca, bots, targets, folders, profiles, content, context, *, expected_hash=None,
          replacements=(), rebind=False):
    previous_state, state, teams = read_state(orca)
    destination = team_identity(context)
    changes = plan(folders, profiles, state, content)
    domain = "dominio" in context
    for role, profile in profiles.items():
        folder = json.dumps(targets[role].directory, ensure_ascii=False)
        managed = bool(state.get(role, {}).get(profile["id"]))
        phase = "atualização de cadastro com arquivos gerenciados" if managed else "primeira aplicação gerenciada"
        print(f"{role} → {profile['name']} ({profile['agent']}) | pasta {folder} em ~/.orca/bots | {phase}")
    if domain and not any(c.status == "preservar" for c in changes):
        old = next(c for c in changes if str(c.path) == "legion-domain.json")
        if old.before and old.status == "atualizar":
            installed = json.loads(old.before.content)
            proposed = json.loads(old.content)
            if (installed.get("domainId") == proposed["domainId"] and
                    installed.get("bootstrapRevision", -1) > proposed["bootstrapRevision"]):
                raise InstallError("Pacote anterior à revisão instalada.")
    if expected_hash is not None:
        preview = domain_preview(previous_state, state, teams, destination, changes, targets, profiles)
        selection = offline_selection(preview, expected_hash, replacements, rebind, changes)
    else:
        selection = select(changes)
    if selection is None:
        print("Nenhuma alteração aplicada.")
        return
    selected, preserved = selection
    if domain and preserved:
        report_preserved(preserved)
        raise InstallError("A ativação exige a revisão de todos os arquivos divergentes. Nenhum arquivo foi gravado.")
    pending = recover(orca, targets, destination, changes, previous_state, state, teams, profiles) if domain else None
    if not selected and domain and pending:
        # Complete the registry if the process stopped after publishing the last file.
        bot = profiles["orchestrator"]["id"]
        if teams.get(bot) == destination and all(state.get("orchestrator", {}).get(bot, {}).get(str(c.path)) == managed_digest(c) for c in changes):
            clear_pending(orca)
            return
    elif not selected and not (domain and expected_hash and teams.get(profiles["orchestrator"]["id"]) != destination):
        print("Nenhuma alteração aplicada.")
        report_preserved(preserved)
        return
    if expected_hash is None and not confirm_team(selected, profiles, state, teams, destination):
        print("Instalação cancelada. Vínculos e arquivos preservados.")
        return
    print(f"Gravar {len(selected)} · Preservar {len(preserved)}")
    if expected_hash is None and input(
        "Com o Orca fechado, digite APLICAR para gravar e conferir. Enter cancela. "
    ).strip() != "APLICAR":
        print("Instalação cancelada.")
        return

    def check_registry():
        for parent, name, fd in ((home, registry_root()[1], orca), (orca, "bots", bots)):
            if identity(os.stat(name, dir_fd=parent, follow_symlinks=False)) != identity(os.fstat(fd)):
                raise InstallError("O diretório do Orca mudou. Abra o instalador novamente.")
        if find_targets(bots, profiles) != targets:
            raise InstallError("O cadastro mudou desde a prévia. Abra o instalador novamente.")

    check_registry()
    if get_file(orca, Path(STATE)) != previous_state or plan(folders, profiles, state, content) != changes:
        raise InstallError("A instalação mudou desde a prévia. Abra o instalador novamente.")
    backup = create_backup(orca, targets, selected, previous_state)
    print(f"Backup local em ~/.orca/{backup}", flush=True)
    if domain and not pending:
        record = dict(intent(targets, destination, changes, previous_state), backup=backup)
        put_file(orca, PENDING, None, json.dumps(record).encode(), 0o600, False, None)
    applied = []
    with directory(orca, Path(backup)) as archive:
        try:
            check_registry()
            for change in selected:
                check_registry()
                if get_file(orca, Path(STATE)) != previous_state:
                    raise InstallError("O registro mudou.")
                mode = change.before.mode & 0o777 if change.before else 0o600
                recovery_path = Path("bots") / targets[change.role].directory / change.path
                put_file(
                    folders[change.role], change.path, change.before, change.content, mode, True, applied,
                    backup=archive, recovery_path=recovery_path,
                )
            check_registry()
            for item in applied:
                if not matches_after_move(get_file(item.parent, item.path), item.installed):
                    raise InstallError(f"Arquivo alterado durante a aplicação em {item.path}.")
            for change in changes if domain else selected:
                actual = get_file(folders[change.role], change.path)
                if not actual or actual.content != change.content:
                    raise InstallError("Conteúdo alterado antes de confirmar.")
                state.setdefault(change.role, {}).setdefault(profiles[change.role]["id"], {})[str(change.path)] = managed_digest(change)
                teams[profiles[change.role]["id"]] = destination
            data = json.dumps({"versao": 2, "perfis": state, "equipes": teams}, sort_keys=True).encode()
            put_file(
                orca, Path(STATE), previous_state, data, 0o600, False, applied,
                backup=archive, recovery_path=Path(STATE),
            )
        except (OSError, InstallError, KeyboardInterrupt) as exc:
            failures = rollback(applied, archive)
            if domain and not pending and not failures:
                clear_pending(orca)
            status = "Confira o backup e recupere " + ", ".join(failures) if failures else "Alterações revertidas."
            raise InstallError(f"{exc or 'Instalação interrompida.'} {status}") from None
    if domain:
        clear_pending(orca)
    print(f"{len(selected)} arquivo(s) gravados e conferidos.")
    report_preserved(preserved)
    print("Abra novas conversas no Orca para conferir os perfis.")


def extract(path, content):
    path = path.expanduser()
    path.mkdir(mode=0o700)
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for (role, name), data in content.items():
            put_file(fd, Path(role) / name, None, data, 0o600, True, None)
    finally:
        os.close(fd)
    print(f"Arquivos para revisão em {path}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--extrair", type=Path, metavar="PASTA", help="extrai a proposta em uma pasta nova")
    mode.add_argument("--previa-json", action="store_true", help="lê a prévia de ativação de domínio")
    mode.add_argument("--aplicar", metavar="HASH", help="confirma a prévia de domínio com o Orca fechado")
    parser.add_argument("--worker-db", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--substituir", metavar="CAMINHO", action="append", default=[],
                        help="confirma a troca de um arquivo divergente após revisar o conteúdo")
    parser.add_argument("--reatribuir", action="store_true", help="confirma a troca do vínculo anterior do bot")
    args = parser.parse_args()
    if sys.version_info < (3, 9) or sys.platform not in ("darwin", "linux"):
        parser.error("Use Python 3.9 ou superior no macOS ou Linux.")
    import fcntl

    with ZipFile(sys.argv[0]) as package:
        info = json.loads(package.read("perfis.json"))
        if (args.previa_json or args.aplicar is not None) and info.get("formato") != "dominio":
            parser.error("A prévia por hash está disponível apenas no pacote de domínio.")
        if args.aplicar is None and (args.substituir or args.reatribuir):
            parser.error("Use --substituir e --reatribuir com --aplicar HASH.")
        profiles = info["perfis"]
        content = {
            (role, name): package.read(f"perfis/{role}/{name}")
            for role, profile in profiles.items()
            for name in profile["files"]
        }
        if args.extrair:
            for name in ("LICENSE", "skills/NOTICE.md", "skills/diagram-design/LICENSE"):
                content[("", name)] = package.read(name)
    if args.extrair:
        extract(args.extrair, content)
        return 0
    context = info["contexto"]
    if not args.previa_json:
        print(f"{context['grupo']} | {context['projeto']} | {context['workspace']}")
    root, registry = registry_root()
    home = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        with directory(home, Path(registry)) as orca:
            try:
                lock = fcntl.LOCK_SH if args.previa_json else fcntl.LOCK_EX
                fcntl.flock(orca, lock | fcntl.LOCK_NB)
            except BlockingIOError:
                raise InstallError("Há outro instalador Legion em execução.") from None
            with directory(orca, Path("bots")) as bots:
                targets = find_targets(bots, profiles)
                with ExitStack() as opened:
                    folders = {}
                    for role, target in targets.items():
                        folder = opened.enter_context(directory(bots, Path(target.directory)))
                        if identity(os.fstat(folder)) != target.identity:
                            raise InstallError("O cadastro mudou. Abra o instalador novamente.")
                        folders[role] = folder
                    if args.worker_db:
                        # O painel só repassa --substituir e --reatribuir depois que a pessoa confirma
                        # a prévia com esse mesmo hash; offline_selection confere cada caminho.
                        if not args.aplicar:
                            raise InstallError("Confirmação inválida.")
                        meta = json.loads(content["orchestrator", "legion-domain.json"])
                        db = sqlite3.connect(args.worker_db.as_uri() + "?mode=rw", uri=True, timeout=0)
                        opened.callback(db.close)
                        db.execute("BEGIN IMMEDIATE")
                        row = db.execute("SELECT revision,bot FROM domains WHERE id=?", (meta["domainId"],)).fetchone()
                        if row != (meta["bootstrapRevision"], profiles["orchestrator"]["id"]) or db.execute(
                                "SELECT 1 FROM claims WHERE domain=?", (meta["domainId"],)).fetchone():
                            raise InstallError("Domínio ocupado ou alterado.")
                    if not args.previa_json and get_file(orca, PENDING) and "dominio" not in context:
                        raise InstallError("Ativação interrompida. Retome o domínio antes de instalar.")
                    if args.previa_json:
                        previous, state, teams = read_state(orca)
                        changes = plan(folders, profiles, state, content)
                        dest = team_identity(context)
                        preview = domain_preview(previous, state, teams, dest, changes, targets, profiles, text=True)
                        bot = profiles["orchestrator"]["id"]
                        preview["pending"] = bool(get_file(orca, PENDING))
                        preview["verified"] = not preview["pending"] and teams.get(bot) == dest and all(
                            installed_now(c, state.get("orchestrator", {}).get(bot, {})) for c in changes)
                        print(json.dumps(preview, ensure_ascii=False))
                    else:
                        apply(home, orca, bots, targets, folders, profiles, content, context, expected_hash=args.aplicar,
                              replacements=args.substituir, rebind=args.reatribuir)
    finally:
        os.close(home)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (EOFError, KeyboardInterrupt):
        sys.exit("Instalação cancelada.")
    except (OSError, InstallError, sqlite3.Error) as exc:
        sys.exit(f"Não foi possível concluir. {exc}")
