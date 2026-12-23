---
name: detox-skill
description: Executar e diagnosticar testes Detox de React Native em simulador iOS ou emulador Android isolado.
---

# Validação mobile com Detox

Leia as regras de E2E, os scripts e a configuração Detox da revisão. Confirme a variante do app, o destino dos serviços, os dados autorizados e os binários da aplicação e de teste. Não reutilize um build de revisão desconhecida. Use as rotinas do projeto para selecionar e executar os testes afetados.

No iOS, confira scheme, runtime e simulador de teste com XcodeBuildMCP se exposto e autorizado, ou com as ferramentas locais do projeto. A skill não instala nem disponibiliza Detox, XcodeBuildMCP ou simuladores; registre casos não executados e seu impacto no aceite. No Android, compare o AVD esperado com `emulator -list-avds`. Confira o alvo com `adb devices -l` e direcione comandos ao serial do emulador reservado. Se faltar o alvo configurado, bloqueie apenas os casos afetados. Não troque a versão do sistema, apague dados ou use dispositivos pessoais por conta própria.

Isole os usuários, o bundler, as portas, os artefatos e os dispositivos entre execuções. Valide permissões, segundo plano, reconexão e recuperação quando o fluxo exigir. Use condições observáveis e a sincronização do Detox. Não desative a sincronização global nem aumente timeouts para mascarar falhas.

Em erro, diferencie falha de instalação, sincronização, seletor, dados e comportamento do app. Registre plataforma, versão, build, caso, comando, estado visível e logs sanitizados fora da worktree. Um resultado no iOS não comprova o Android e vice-versa.
