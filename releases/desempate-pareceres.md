## Desempate dos pareceres, verificadores independentes e rotas de manutenção

Quando QA, Revisor ou Design reprovam a revisão final, a decisão volta para você na própria etapa. **Corrigir** devolve o trabalho ao responsável com os achados da rodada. **Contestar parecer** pede ao mesmo especialista que reavalie o achado na mesma revisão, com o seu argumento, uma vez por parecer e revisão. **Dispensar achado** aceita o risco com uma justificativa que fica nas **Evidências** e libera a verificação final. Os pareceres ficam independentes: o Revisor não recebe o parecer do QA, e as alegações do Developer chegam marcadas como algo a verificar no diff.

### Independência dos pareceres

A prévia da nova entrega e **Verificar configuração** avisam quando QA, Revisor ou Design usam o mesmo provedor de quem escreveu o código, o plano ou a interface, e quando QA e Revisor usam o mesmo modelo. O Product Designer passa a usar Claude por padrão nas equipes novas.

### Testes automatizados e ajuste de rota

**QA automatiza os testes que faltam** inclui uma etapa do QA Engineer depois da implementação, antes de fixar a revisão. O planejamento pode propor incluir ou remover documentação, revisão de design ou automação de testes; o ajuste aparece na aprovação do plano e só vale depois dela.

### Rotas de manutenção e benchmark

As rotas **Manutenção · dependências** e **Manutenção · achados de segurança** exigem a evidência de um scanner antes da verificação final. O campo **Rótulo de benchmark** agrupa entregas, e `node scripts/benchmark.mjs` compara os grupos por tempo, tokens, vetos e correções, seguindo `docs/benchmark.md`.

### Como atualizar

Atualize o plugin pelo Orca. Em equipes existentes, abra **Rotas** e use **Adicionar rotas de manutenção**: elas entram como rascunho para revisar e publicar. Para que QA automatize testes, autorize os caminhos de teste com escrita em **Equipe → Perfis e acessos**. O perfil do Product Designer de equipes existentes não muda; troque o provedor se **Verificar configuração** mostrar o aviso. Os textos novos foram traduzidos nos 11 idiomas e conferidos por testes automatizados e renderização em Node; a interface não foi conferida em navegador nem no Orca com contas reais.
