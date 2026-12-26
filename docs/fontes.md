# Fontes de skills

[Legion](../README.md) · [Equipe e perfis](equipe.md) · [Perfis, skills e integrações](perfis.md) · [Compatibilidade](compatibilidade.md)

Em **Equipe → Fontes**, a equipe consulta uma biblioteca externa, compara versões e escolhe o que um especialista pode receber. A primeira fonte é o [ECC](https://github.com/affaan-m/ECC). Ela vem desligada. As skills do Legion e as da equipe continuam em **Perfis e acessos**.

## Da consulta ao uso

1. **Ligue a fonte.** Isso libera a consulta. Nada é lido ainda.
2. **Consulte as atualizações ou importe um clone local.** A consulta usa o repositório oficial e fixa um commit exato. O clone é lido sem rede, pelo commit atual, sem considerar arquivos soltos da pasta. Nenhum script, hook ou instalador da fonte é executado.
3. **Abra uma skill do catálogo.** A prévia mostra o texto, a licença, os arquivos auxiliares, o que foi ignorado e o que mudou desde a consulta anterior.
4. **Ative o conteúdo fixado por entrega** na área **Na equipe**. A equipe só precisa fazer isso uma vez. Veja o efeito no banco local em [Compatibilidade](compatibilidade.md#conteúdo-fixado-e-banco-v3).
5. **Aprove a versão e escolha quem vai usar**, no mesmo painel de leitura. O vínculo vale para entregas novas.

Consultar não aprova, e aprovar não vincula. Uma versão nova na origem aparece como candidata e não substitui a aprovada. Em **Adaptar o texto**, a equipe pode corrigir um exemplo antes de aprovar. Se a origem também mudar, a situação passa a pedir comparação manual.

## O que pode ser aprovado

Nesta versão, só skills em um único Markdown, de até 64 KiB, com licença permissiva reconhecida e procedência confirmada. Agentes, regras, comandos e skills com arquivos auxiliares ficam na prévia.

| Impedimento | O que fazer |
| --- | --- |
| Parece conter uma credencial, instala algo sozinho, tem trecho executado na leitura ou pede para ignorar permissões | Adapte o texto e confira de novo. |
| Procedência não confirmada | O clone está em um commit que o Legion ainda não viu no endereço oficial. Consulte as atualizações. |
| Licença pendente | Use outro item ou escreva um procedimento próprio. |
| Depende de arquivos auxiliares | Aguarde o suporte a recursos ou adapte o método em uma skill da equipe. |

O cabeçalho da skill de origem é refeito só com nome e descrição. Modelo, ferramentas e permissões declarados na fonte são descartados. Uma skill externa nunca amplia escrita, rede, comandos, MCPs, caminhos ou delegação.

## Conteúdo fixado por entrega

Cada entrega nova guarda a versão e a ordem das skills de cada perfil e projeto, incluindo as do Legion e as da equipe. Uma retomada usa os mesmos textos, sem rede e depois de atualizar o plugin. Uma skill escolhida que não puder ser lida impede só a etapa que depende dela.

- **Desligar a fonte** interrompe consultas e sugestões. Os vínculos continuam.
- **Desvincular** retira o item das entregas novas. As que já começaram mantêm a versão fixada.
- **Revogar** alcança toda aprovação com o mesmo conteúdo e impede também as etapas de entregas que já o fixaram. O Legion pede a parada do que estiver rodando e não escolhe um substituto. A entrega precisa ser refeita sem o item.
- **Voltar a uma seleção anterior** restaura os vínculos, exceto os revogados.

## Sugestões por evidência

A opção **Sugerir skills por evidência do projeto** vem desligada. Com ela, cada sugestão em **Perfis e acessos → Skills** aponta o manifesto que a justifica e o módulo em que ele está. Dois módulos nunca somam evidências. Uma tag genérica, como `backend`, não basta para sugerir um framework. Sem evidência suficiente, use a busca manual.

A leitura usa só nomes de arquivos e dependências declaradas, no próprio computador. Salvar para um projeto alcança todos os módulos dele. **Não sugerir esta versão** vale para o perfil e o projeto atuais, até o conteúdo mudar.

## Aprendizado revisado

Opcional e desligado. Você registra uma correção, aponta a entrega que a motivou e escolhe perfil e projeto. Depois de aprovada, ela entra no briefing das etapas daquele perfil naquele projeto. As etapas de parecer, como QA, revisão, Design Review e arquitetura, não a recebem. Editar devolve a proposta à revisão. Com um módulo informado, ela fica só para consulta, porque as etapas ainda não informam o módulo.

Nada é capturado de conversas, e nenhuma proposta sai do computador.

## Adicionar outra fonte

Uma fonte é um adaptador revisado em `plugin/`, registrado em `plugin/sources.mjs`. Ele identifica o formato, pagina o inventário e traduz o cabeçalho. Limites, validação, aprovação e entrega são comuns. `scripts/fixtures/fonte.mjs` traz um segundo adaptador, com outra organização de pastas, usado nos testes.

```sh
node --test scripts/sources.test.mjs scripts/source-delivery.test.mjs scripts/applicability.test.mjs
```

Ao mudar uma skill do pacote, execute `node scripts/catalogo-skills.mjs` para atualizar `plugin/legion-index.mjs`.
