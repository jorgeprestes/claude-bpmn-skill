# Layout sem cruzamento evitável entre setas

**Status:** implementada em 08/12/2026; revisão rodada 1 Pendente (1 P1, corrigido), rodada 2 Aprovado. Sexto exemplo de aceite (tarefa com evento de borda) aprovado pelo usuário em 08/12/2026, depois da revisão rodada 2. Aprovada pelo usuário em 08/12/2026, com os cinco exemplos de aceite propostos e o uso de `collab-lanes-blackbox.bpmn` como fixture vermelho.
**Classe:** intermediária. Muda o desenho gerado pelo `layout` (geração do zero de colaboração e de
processo com raias). Não mexe em dado irreversível, não muda o contrato do `validate` nem o caminho
de resync, e um `git revert` desfaz tudo.

**A aprovação autoriza:** implementar e commitar localmente na branch
`claude/fix-cruzamentos-setas-d7f453`, rodar os testes e a revisão independente.
**Não autoriza:** publicar (push, PR), merge, mudar a versão do plugin nem atualizar o plugin
instalado (`~/.claude/plugins/cache/...`).

## Objetivo

A spec anterior (`2026-12-07-layout-raias-piscinas.md`) cobrava que nenhuma seta atravessasse um
elemento. Cruzamento entre setas ficou fora dos critérios: no roteador ele custa quase nada
(`CROSS = 3`, contra 30 de dividir trecho). O exercício do restaurante, refeito com a versão 1.4.0,
saiu com 6 cruzamentos. O fixture neutro `collab-lanes-blackbox.bpmn` (oficina com cliente
caixa-preta) reproduz os mesmos 6, nas mesmas coordenadas.

Os cruzamentos têm três causas:

1. **Os fluxos de mensagem são roteados depois dos fluxos de sequência.** Quando um retorno é
   roteado, os fluxos de mensagem que descem da piscina caixa-preta até as tarefas ainda não
   existem. O retorno passa pelo topo da raia e acaba cruzando esses fluxos (4 dos 6 casos).
2. **A ordem de roteamento prende a porta errada.** O fluxo de ida sai primeiro, pela porta de
   baixo do gateway. Depois o retorno, que só ficaria livre de cruzamentos saindo por baixo,
   encontra essa porta ocupada e contorna por cima, cruzando o fluxo que desce da raia de cima.
   O mesmo vale para os ramos de um gateway que vão para raias diferentes: no `big-lanes.bpmn`, os
   ramos "yes" e "no" se cruzam na saída e na chegada, num total de 29 cruzamentos.
3. **O ramo com mensagem fica na linha de baixo.** Num gateway exclusivo, o primeiro ramo do
   documento fica na linha de cima. Quando o ramo de baixo tem uma tarefa que troca mensagem com a
   piscina de cima, o fluxo de mensagem sobe e cruza o ramo de cima.

O resultado esperado: o `layout` evita cruzamento de seta com seta, incluídos os fluxos de
mensagem, sempre que houver um caminho sem cruzamento a um custo razoável. Isso vale sem criar
trecho dividido entre setas e sem seta atravessando elemento.

## Já decidido — não redecidir

- Tudo o que a spec anterior pôs em "Já decidido" continua: a DI é gerada pelo script, o resync é
  não destrutivo, o drill-down de subprocesso é mantido, processo simples continua no
  `bpmn-auto-layout`, e o algoritmo é o de colunas, trilhas, linhas e roteamento A* em grade.
- Os exemplos de aceite da spec anterior continuam valendo, e os testes deles não mudam.
- O modelo do exercício não entra no repositório, que é público. Ele serve só de conferência
  manual, fora do repositório.

## Escopo

- Entra, tudo em `skills/bpmn/scripts/lib.mjs`:
  1. **Fluxos de mensagem primeiro.** Numa colaboração, os fluxos de mensagem são roteados antes
     dos fluxos de sequência, contornando os elementos. Depois, cada processo roteia os seus fluxos
     de sequência com os fluxos de mensagem já marcados na grade, e cruzar um deles passa a ter
     custo.
  2. **Custo de cruzar maior que o de desviar.** O custo de cruzar sobe de 3 para 60, o equivalente
     a um desvio de 600 px por cruzamento. O custo de dividir trecho sobe de 30 para 100 por passo,
     para continuar maior que o de cruzar: o roteador não troca um cruzamento por seta sobreposta.
     Os valores vêm do experimento descrito em "Notas de implementação".
  3. **Reparo por pares.** Depois de rotear tudo, cada seta que cruza outra, ou divide trecho com
     ela, é refeita junto com uma seta que tem uma ponta no mesmo elemento, na ordem inversa da
     original: a que tinha saído depois sai primeiro e pega a porta de que precisa. O resultado só
     fica se o total de cruzamentos cair sem aumentar o trecho dividido, ou se o trecho dividido
     cair sem aumentar os cruzamentos. São no máximo 3 passadas, sem aleatoriedade, então o
     resultado continua o mesmo a cada execução.
  4. **Ordem dos ramos pelo lado da mensagem.** Na saída de um gateway, o ramo que troca mensagem
     com uma piscina acima vai para a linha de cima, e o que troca com uma piscina abaixo vai para a
     de baixo. O ramo é contado até o próximo ponto de junção. Sem mensagem envolvida, vale a ordem
     do documento, como hoje.
  5. **Eventos de borda como obstáculo.** O interior do evento de borda passa a ser bloqueado na
     grade, sem a folga dos outros elementos, para a porta do hospedeiro continuar livre. Sem isso, o
     desvio mais caro fazia uma seta passar por dentro de um evento de borda vizinho no
     `lanes-boundary.bpmn`.
- Entra também: os testes novos, a atualização de `SKILL.md` e `references/bpmn-reference.md`
  (cruzamento evitado é convenção, não norma) e o status desta spec.
- Fica fora:
  - **Resync.** Os elementos novos num arquivo que já tem desenho continuam com o roteamento simples
    de hoje (`orthoWaypoints`).
  - **Processo simples sem raias.** Ele continua no `bpmn-auto-layout`, que tem o roteador próprio.
  - **Zerar cruzamento a qualquer custo.** Um cruzamento que só some com um desvio maior que o custo
    configurado fica. O caso conhecido é o `lanes-boundary.bpmn`: quatro eventos de borda num mesmo
    hospedeiro, com saídas para quatro tarefas empilhadas. Ele cai de 12 cruzamentos para 1.
  - **Trecho dividido na chegada a um evento** que recebe mais de três fluxos, já listado em
    "Depois, com gatilho" da spec anterior.
  - **Versão do plugin.** Ela sobe num PR à parte, como foi feito com a 1.4.0.
  - **Novo fixture com o modelo do exercício.** O `collab-lanes-blackbox.bpmn` já é a versão neutra
    dele e reproduz os dois padrões, com os mesmos 6 cruzamentos. Ele serve de fixture vermelho, sem
    arquivo novo. Os dois padrões ficam isolados nos testes, pelo nome das setas.

## Exemplos de aceite

- Na oficina com cliente caixa-preta, nenhuma seta cruza outra.
- No processo grande com cinco raias, nenhuma seta cruza outra.
- Um retorno não cruza os fluxos de mensagem que descem até as tarefas da sua raia.
- O ramo que troca mensagem com a piscina de cima fica acima do ramo direto do mesmo gateway.
- Nenhum diagrama de teste com raias ganha cruzamento ou trecho dividido em relação à versão 1.4.0.
- Na tarefa com evento de borda, o caminho normal fica na linha da tarefa mesmo quando a exceção avisa a piscina de cima.

## Critérios de aceite

- [ ] `npm test` verde, com os 60 testes atuais e os novos (terminal).
- [ ] O teste "Gerar o layout duas vezes produz o mesmo arquivo." continua verde, ou seja,
  `layout --rebuild` segue idempotente (terminal).
- [ ] O exercício do restaurante, gerado pela skill corrigida, sai com 0 cruzamentos, 0 setas
  atravessando elemento e 0 trechos divididos (conferência manual com o script de conferência, fora
  do repositório, sem editar o exercício).
- [ ] `SKILL.md` e `references/bpmn-reference.md` dizem que o layout evita cruzamento entre setas,
  como convenção (leitura).
- [ ] A CI do GitHub fica verde quando o PR for aberto, num Gate à parte (CI).

## Erros e segurança

- Fluxo de mensagem sem caminho na grade: ele não é desenhado, como hoje. O `validate` acusa a falta
  do desenho, e os fluxos de sequência são roteados sem ele.
- Reparo que não melhora: a rota original volta exatamente como era, inclusive a ocupação da grade.
- Fluxo de mensagem dentro da mesma piscina (`internal-msgflow.bpmn`) não entra na ordem dos ramos,
  porque não tem lado.
- Não há dado pessoal nem segredo envolvido.

## Foco de revisão

- Retorno que só fica sem cruzamento se outro fluxo do mesmo gateway trocar de porta → exemplo
  "Na oficina…" (setas `F19`/`F20` e `F30`/`F21`).
- Ramos de gateway que vão para raias diferentes e se cruzam na saída e na chegada → exemplo "No
  processo grande…" (`f4`/`f5`, `f6`/`f7`).
- O reparo não pode trocar cruzamento por trecho dividido nem por seta atravessando elemento →
  exemplo "Nenhum diagrama… ganha…" e teste existente "Nenhum fluxo de sequência atravessa…".
- Evento de borda vizinho atravessado por seta → `lanes-boundary.bpmn` no exemplo "Nenhum diagrama…
  ganha…", com a checagem de atravessar estendida aos eventos de borda que não são ponta da seta.
- Ordem dos ramos não pode mudar o desenho de processo sem fluxo de mensagem → exemplo "Nenhum
  diagrama… ganha…" e o teste existente "Dois ramos de um gateway na mesma raia não se sobrepõem.".
- Resultado diferente a cada execução → teste existente "Gerar o layout duas vezes…".
- Tempo: o reparo roda A* extras. O `big-lanes.bpmn` passou de cerca de 190 ms para 350 ms no
  experimento → duração do `npm test` comparada antes e depois.

## Validação

- `cd skills/bpmn && npm test` verde (hoje: 60 testes).
- Conferência manual do exercício com o script de conferência: 0 cruzamentos, 0 atravessando, 0
  trechos divididos.
- Contagens medidas no experimento, com o script de conferência:

  | Fixture | Cruzamentos 1.4.0 → novo | Trechos divididos 1.4.0 → novo |
  | --- | --- | --- |
  | `collab-lanes-blackbox.bpmn` | 6 → 0 | 0 → 0 |
  | `big-lanes.bpmn` | 29 → 0 | 0 → 0 |
  | `lanes-boundary.bpmn` | 12 → 1 | 2 → 1 |
  | demais com raias ou colaboração | 0 → 0 | 0 → 0 |

## Riscos

- **Desvio longo demais.** Um custo de cruzar alto faz o retorno contornar a piscina inteira por
  baixo; no fixture da oficina, o retorno `F19` desce até a borda de baixo da piscina. Mitigação: o
  custo fica num valor só (60) e o reparo só aceita mudança que reduz cruzamento. Volta: baixar o
  custo ou `git revert`. Confirmado num desenho real em 09/12/2026; o achado está em "Depois, com
  gatilho".
- **Forma estranha depois do reparo.** O reparo aceita a primeira troca que melhora, não a melhor.
  No `big-lanes.bpmn`, um fluxo de ida passa a sair por cima do gateway para descer à raia de baixo,
  sem cruzar nada. Mitigação: a revisão confere os desenhos de antes e depois. Escolher a melhor
  troca fica em "Depois, com gatilho".
- **Fluxo de mensagem sem os fluxos de sequência na grade.** Antes, ele desviava dos fluxos de
  sequência; agora são eles que desviam dele. Num caso extremo, o fluxo de mensagem pode passar por
  um canal de que um fluxo de sequência precisava. Mitigação: o exemplo "Nenhum diagrama… ganha…"
  cobre todos os fixtures de colaboração.

## Plano

1. Testes vermelhos com os exemplos de aceite (um commit só de teste).
2. Mudanças em `lib.mjs`, até os testes passarem.
3. `SKILL.md`, `references/bpmn-reference.md` e o status desta spec.
4. Revisão independente (skill `revisao`, em subagente).
5. Conferência manual do exercício, fora do repositório.
6. Pedir autorização para push e PR (o repositório não tem `AGENTS.md` com a linha
   `**main protegida:**`).

## Notas de implementação

- Experimento feito numa cópia da skill fora do repositório, antes desta spec. Com custo de cruzar
  igual a 40, o retorno da oficina ainda cruzava 2 setas, porque contornar por baixo da piscina
  custava mais. Com 60, 80 e 100, os resultados foram iguais. O custo de dividir trecho precisa
  ficar acima do de cruzar: com 30, o retorno do `big-lanes` passava a dividir 15 px com o fluxo
  vizinho em vez de cruzar.

- Na implementação, o `sharedLength` passou a agrupar os segmentos pela linha onde estão. A versão
  que comparava todos os pares dominava o tempo do `big-lanes`. Em medições intercaladas com a
  1.4.0 (a máquina oscila), o layout do `big-lanes` foi de cerca de 140 ms para 340 ms.
- Conferência do exercício, fora do repositório, com a skill corrigida: 0 cruzamentos, 0 setas
  atravessando elemento, 0 trechos divididos, `validate` e `lint` limpos.
- `layout --rebuild` aplicado duas vezes em todos os fixtures com raias ou colaboração deu arquivos
  idênticos.
- Revisão rodada 1: a ordem dos ramos pelo lado da mensagem também valia na saída de uma tarefa
  com evento de borda, e o caminho de exceção que avisa a piscina de cima tomava a linha da tarefa.
  Ela passou a valer só na saída de gateway, como o item 4 do Escopo diz, com um teste a mais
  (caso embutido no próprio teste, sem fixture novo). O `lane-gap.bpmn` entrou na lista do teste de
  regressão.

## Depois, com gatilho

- Escolher, no reparo, a melhor troca entre as candidatas (menos cruzamentos, depois menor
  caminho), e não a primeira que melhora. Gatilho: um desenho real com uma forma estranha depois do
  reparo.
- Um fixture em que a guarda do reparo "sem aumentar o trecho dividido" decida o desenho (hoje
  nenhum a faz agir; revisão rodada 1, achado #3). Gatilho: qualquer mudança na condição de aceite
  do reparo.
- Fluxo de mensagem que poderia contornar por fora, com desvio bem menor que ~600 px, e ainda cruza
  um fluxo de sequência (revisão rodada 2, achado #9: `f2 x M1` no caso da tarefa com evento de
  borda, que custaria uns 190 px). O custo de cruzar vale para os fluxos de sequência, e os de
  mensagem são roteados antes, sem esse custo. Gatilho: um desenho real com esse cruzamento.
- Cruzamento entre fluxos de mensagem de duas piscinas caixa-preta empilhadas. Gatilho: o mesmo da
  spec anterior, um exercício com dois participantes externos.
- Retorno que contorna a piscina por baixo e atravessa raias de outros papéis (o risco "Desvio
  longo demais", confirmado no exercício do restaurante com a versão 1.4.1, em 09/12/2026). No
  fixture da oficina, o retorno `F19` (`Another repair?` → `G_JoinRequest`, rótulo `yes`) sai e
  chega na raia Advisor, mas desce até a borda de baixo da piscina e atravessa Cashier, Mechanic e
  Apprentice: cerca de 2.210 px, contra 1.350 px na 1.4.0, quando corria dentro da raia Advisor
  e cruzava a `F08` e dois fluxos de mensagem. O desenho fica sem cruzamento, mas quem lê pode
  entender que a volta passa por papéis que não participam dela. Caminhos possíveis, a decidir numa
  spec própria: um custo para atravessar raia que não é a de origem nem a de destino da seta, ou um
  teto de desvio acima do qual o retorno aceita cruzar. Gatilho: um segundo desenho real com um
  retorno atravessando raias de outros papéis, ou a decisão de tratar este caso.
  - **Segundo desenho real, em 09/12/2026: gatilho atingido.** No TO-BE v1 do mesmo exercício
    (`estudos-bpmn/restaurante-salgueiro/solicitar-pedido-to-be-v1.bpmn`, commit `483b229`, gerado
    pela 1.4.1), o caso aparece numa seta de ida, e não num retorno. A `F03` (`Há mesa
    disponível?` → junção da mesa, rótulo `Sim`) sai e chega na raia Recepcionista, mas o ramo
    `Não` desce até a raia Sistema (inclui na fila, informa a previsão, espera a mesa, avisa o
    cliente) e volta à junção. A `F03` contorna esse ramo por baixo e atravessa as raias Garçom e
    Sistema: cerca de 1.440 px, sem cruzamento. Por cima, ela cruzaria os dois fluxos de mensagem
    que sobem das tarefas da raia Sistema para o cliente. A spec própria deve tratar qualquer seta
    de sequência, de ida ou de retorno, que atravessa raia que não é a de origem nem a de destino.
- Retorno que ainda cruza duas setas num desenho real (TO-BE v1 do exercício do restaurante, o
  mesmo arquivo do item anterior, 09/12/2026). A `F21` (`Cliente fará novo pedido?` → junção do
  pedido, rótulo `Sim`, as duas na raia Garçom) sai por cima do gateway, porque a saída de baixo é
  do ramo `Não`, que desce para a raia Sistema. Ela corre acima da linha da raia e, como a entrada de
  cima da junção é da seta que chega da raia Recepcionista, desce no meio da cadeia do pedido para
  entrar na junção por baixo. Assim cruza a `F12` (`Lançar pedido na comanda digital` → `Enviar
  pedido à cozinha`, que desce para a raia Sistema) e o fluxo de mensagem `prato`. No AS-IS, o
  retorno equivalente terminava sem cruzamento, contornando a piscina. Não foi conferido se existe
  rota com menos cruzamentos. Gatilho: a spec própria do item anterior, que usa o mesmo desenho;
  antes de decidir, medir as rotas possíveis da `F21`.
