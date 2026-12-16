[**Baixar o pacote de instalação para o Orca**](https://github.com/elourenco/legion-orca-bots/releases/download/@TAG@/legion-orca-bots-@TAG@.zip) · [Guia de instalação e recuperação](https://github.com/elourenco/legion-orca-bots/blob/@TAG@/docs/instalacao.md)

O ZIP contém oito perfis, incluindo o Product Designer sob demanda, as skills, o instalador e a referência offline. Use Python 3.9 ou superior. RTK é opcional quando o projeto permite comandos diretos. O instalador atualiza bots já cadastrados e preserva a escolha do agente.

## Instalação

1. Baixe o ZIP e o arquivo `.zip.sha256` da seção **Assets** para a mesma pasta. No terminal, abra essa pasta e execute os comandos abaixo. Prossiga apenas se a verificação retornar `OK`.

   ```sh
   shasum -a 256 -c legion-orca-bots-@TAG@.zip.sha256
   unzip legion-orca-bots-@TAG@.zip
   cd legion-orca-bots-@TAG@
   ```

2. Edite o bloco `config` em `config.json`. Ajuste o responsável, o grupo, o workspace, a organização e os repositórios. O formulário de `Referencia.html` funciona offline e não grava no JSON.
3. Cadastre o `Orchestrator` com um provedor conectado e teste uma conversa. Use o modelo e o esforço padrão se necessário. Feche o Orca e execute os comandos abaixo.

   ```sh
   python3 instalar.py --bot Orchestrator
   python3 instalar.py --bot Orchestrator --aplicar
   python3 instalar.py --bot Orchestrator --verificar
   ```

4. Após o `OK`, reabra o Orca e peça em uma conversa nova "Faça um diagnóstico da equipe em modo de leitura. Oriente a configuração de provedores, modelos, esforços, skills, MCPs e conectores. Não altere nada nem envie mensagens."
5. O Product Designer é opcional. Cadastre os demais bots pelos nomes de `Referencia.html`. Para instalar todos, simule com `python3 instalar.py`, feche o Orca e rode `python3 instalar.py --aplicar` e `python3 instalar.py --verificar`. Para instalar um por vez, repita os comandos do passo 3 com o nome entre aspas. Confira os acessos em `docs/instalacao.md`.

Para conferir os prompts sem alterar o Orca, rode `python3 instalar.py --gerar meus-perfis` com uma pasta de saída nova. Ao aplicar mudanças, o instalador guarda os arquivos anteriores em `backup-orca-*` ao lado da raiz dos bots.

**SHA-256 do ZIP**

`@SHA256@`
