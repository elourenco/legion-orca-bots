## Verificações que não terminam deixam de contar como aprovadas

O Legion compara os arquivos do projeto antes e depois de cada etapa e dos testes. Com mais de 2.000 arquivos pendentes no Git, ou quando o Git não respondia, essa comparação era ignorada e a etapa podia passar sem conferência. Agora ela não começa, ou falha com o motivo.

Ao repetir uma etapa que não pôde ser conferida, o que ela alterou continua contando. As mudanças fora dos caminhos do perfil também continuam registradas quando uma tentativa é cancelada.

Em entregas com vários repositórios, uma falha ao verificar um deles interrompe os testes dos outros. O Legion só registra o resultado depois que todos param, e um teste interrompido por ele não volta como erro para o Desenvolvedor.

### Como atualizar

Atualize o plugin no Orca. Os perfis, as rotas e os dados locais continuam como estão.

Se o projeto tiver mais de 2.000 arquivos pendentes, versione, remova ou ignore no Git os que não fazem parte da entrega. Sem isso, nenhuma etapa começa, nem as de consulta e plano. Uma etapa em andamento durante a atualização pode pedir para ser repetida.
