## Testes de tela em cada PR e em cada versão

Os testes de tela, que abrem o painel em um navegador com dados simulados, passam a rodar em cada PR e antes de cada publicação. Antes dependiam de execução manual. `bash scripts/testar.sh` reúne os testes do projeto em um comando, e `--tela` roda os de tela. O plugin instalado não muda.

Os testes continuam usando um Orca simulado. Eles não comprovam a operação com conta, modelo, workspace ou conector real.

### Como atualizar

Nenhuma alteração nos perfis ou nas permissões é necessária. Quem contribui com o projeto pode trocar os comandos avulsos de teste por `bash scripts/testar.sh`.
