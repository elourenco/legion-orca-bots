[**Baixar o pacote de instalação para o Orca**](https://github.com/elourenco/legion-orca-bots/releases/download/@TAG@/legion-orca-bots-@TAG@.zip) · [Guia de instalação e recuperação](https://github.com/elourenco/legion-orca-bots/blob/@TAG@/docs/instalacao.md)

O ZIP contém os sete perfis, as skills, o instalador e a referência offline. Use Python 3.9 ou superior. Os prompts usam RTK. O instalador atualiza bots já cadastrados e preserva a escolha do agente.

## Instalação

1. Baixe o ZIP e o arquivo `.zip.sha256` da seção **Assets** para a mesma pasta. No terminal, abra essa pasta e execute os comandos abaixo. Prossiga apenas se a verificação retornar `OK`.

   ```sh
   shasum -a 256 -c legion-orca-bots-@TAG@.zip.sha256
   unzip legion-orca-bots-@TAG@.zip
   cd legion-orca-bots-@TAG@
   ```

2. Edite o bloco `config` em `config.json`. Ajuste o responsável, o grupo, o workspace, a organização e os repositórios. O formulário de `Referencia.html` funciona offline e não grava no JSON.
3. No Orca, cadastre os perfis com os nomes exatos `Orchestrator`, `Researcher`, `Planner`, `Developer`, `Technical Writer`, `QA Engineer` e `Reviewer`. Reúna os bots no grupo configurado. A página `Referencia.html` inclui as instruções de cadastro.
4. Rode `python3 instalar.py` para simular. Confira os nomes e a pasta de destino. Feche o Orca antes de aplicar.

   ```sh
   python3 instalar.py --aplicar
   python3 instalar.py --verificar
   ```

5. Confira um `OK` por bot. Reabra o Orca, conecte os agentes e configure os MCPs conforme `docs/instalacao.md`. Abra uma conversa nova com o Orchestrator e peça uma triagem de leitura de um ticket conhecido.

Para conferir os prompts sem alterar o Orca, rode `python3 instalar.py --gerar meus-perfis` com uma pasta de saída nova. Ao aplicar mudanças, o instalador guarda os arquivos anteriores em `backup-orca-*` ao lado da raiz dos bots.

**SHA-256 do ZIP**

`@SHA256@`
