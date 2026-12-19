import json
import os
from pathlib import Path, PurePosixPath
import signal
import stat
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from instalacao import digest, directory, get_file, identity, InstallError, put_file, rollback


def interrupted(_signal, _frame):
    raise InstallError("Operação interrompida.")


def publish(project, backup, project_path, proposal):
    if not isinstance(proposal, list) or not 1 <= len(proposal) <= 16:
        raise InstallError("Proposta incompatível.")
    planned = []
    seen = set()
    total_size = 0
    for item in proposal:
        path = PurePosixPath(item['path'])
        if not path.parts or path.is_absolute() or str(path) != item['path'] or any(part.startswith('.') for part in path.parts):
            raise InstallError("Caminho incompatível.")
        if path in seen:
            raise InstallError("O mesmo destino apareceu duas vezes na proposta.")
        seen.add(path)
        data = item['content'].encode('utf-8')
        total_size += len(data)
        if len(data) > 65536 or total_size > 262144 or b'\0' in data:
            raise InstallError("Conteúdo incompatível.")
        with directory(project, path.parent) as folder:
            if os.fstat(folder).st_dev != os.fstat(backup).st_dev:
                raise InstallError("O destino e a recuperação precisam compartilhar o sistema de arquivos.")
            try:
                current = os.stat(path.name, dir_fd=folder, follow_symlinks=False)
            except FileNotFoundError:
                current = None
            if current and (not stat.S_ISREG(current.st_mode) or current.st_nlink != 1):
                raise InstallError("O destino mudou para um tipo incompatível.")
        before = get_file(project, path)
        if (digest(before.content) if before else None) != item['beforeHash']:
            raise InstallError("O destino mudou desde a aprovação.")
        if before and (not current or identity(current) != before.identity):
            raise InstallError("A identidade do destino mudou antes da aplicação.")
        planned.append((path, before, data))

    intent = {'version': 1, 'workspace': project_path, 'files': [
        {'path': str(path), 'beforeHash': digest(before.content) if before else None, 'afterHash': digest(data)}
        for path, before, data in planned
    ]}
    put_file(backup, Path('intent.json'), None, json.dumps(intent).encode('utf-8'), 0o600, False, None)
    applied = []
    try:
        for path, before, data in planned:
            if identity(os.stat(project_path, follow_symlinks=False)) != identity(os.fstat(project)):
                raise InstallError("O worktree mudou durante a aplicação.")
            if before and before.content == data:
                continue
            mode = before.mode & 0o777 if before else 0o644
            put_file(project, path, before, data, mode, False, applied, backup=backup, recovery_path=path)
        for path, _, data in planned:
            after = get_file(project, path)
            if not after or after.content != data:
                raise InstallError("O destino mudou durante a verificação.")
        result = {'ok': True, 'files': intent['files']}
        put_file(backup, Path('receipt.json'), None, json.dumps(result).encode('utf-8'), 0o600, False, None)
        return result
    except (OSError, InstallError):
        pending = rollback(applied, backup)
        return {'ok': False, 'rolledBack': not pending, 'pending': pending}


def main():
    for termination in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(termination, interrupted)
    if len(sys.argv) != 3:
        return 1
    project_path, backup_path = sys.argv[1:]
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY
    try:
        proposal = json.loads(sys.stdin.buffer.read(1024 * 1024))
        proof = None
        if isinstance(proposal, dict):
            proof, proposal = proposal['proof'], proposal['proposal']
            if not isinstance(proof, dict):
                raise InstallError("Identidade do worktree incompatível.")
        project = os.open(project_path, flags)
        try:
            if proof is not None:
                meta = os.fstat(project)
                if proof['device'] != str(meta.st_dev) or proof['inode'] != str(meta.st_ino):
                    raise InstallError("O worktree mudou antes da aplicação.")
            backup = os.open(backup_path, flags)
            try:
                meta = os.fstat(backup)
                if meta.st_uid != os.getuid() or meta.st_mode & 0o077:
                    raise InstallError("Diretório de recuperação incompatível.")
                result = publish(project, backup, project_path, proposal)
            finally:
                os.close(backup)
        finally:
            os.close(project)
    except (OSError, InstallError, TypeError, ValueError, KeyError):
        result = {'ok': False, 'rolledBack': False}
    print(json.dumps(result))
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
