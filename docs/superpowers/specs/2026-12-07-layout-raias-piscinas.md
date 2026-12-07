# Layout de colaboração com raias, piscina caixa-preta e fluxos de mensagem

**Status:** aprovada pelo usuário em 07/12/2026; as duas últimas frases de "Exemplos de aceite" foram aprovadas pelo usuário em 07/12/2026, depois da revisão r1 (achados #1 e #2).
**Classe:** intermediária. Muda o comportamento do `layout` (geração do zero) e deixa o `validate`
mais rigoroso. Não mexe em dado irreversível, e um `git revert` desfaz tudo. O `validate` mais
rigoroso muda o contrato num ponto: um arquivo que hoje passa como VALID pode passar a ser
reprovado, se faltar desenho de piscina, raia ou fluxo de mensagem.

**A aprovação autoriza:** implementar e commitar localmente na branch `fix/layout-raias-piscinas`,
instalar as dependências com `npm ci` e rodar os testes.
**Não autoriza:** publicar (push, PR), merge, nem atualizar o plugin instalado
(`~/.claude/plugins/cache/...`).

## Objetivo

O exercício do Restaurante Salgueiro (`~/Projetos/estudos-bpmn`, commit `21b970b`) serviu de teste.
O modelo era uma colaboração com uma piscina caixa-preta (Cliente), uma piscina com processo e
5 raias, e 7 fluxos de mensagem. O `layout` da skill gerou um diagrama com estes defeitos:

1. Nenhuma raia foi desenhada. Quando há colaboração, `generateCollaborationLayout` ignora as raias.
2. A piscina sem processo (caixa-preta) não foi desenhada, porque o código pula participante sem
   `processRef`.
3. Nenhum dos 7 fluxos de mensagem foi desenhado, porque os fluxos com ponta na piscina caixa-preta
   não acham a forma dela.
4. O processo inteiro saiu numa faixa única de 3276 px de largura, sem separação por papel.
5. Mesmo assim, o `validate` respondeu "VALID". Ele só confere os elementos de dentro do processo e
   não cobra o desenho de piscina, raia ou fluxo de mensagem.

Há ainda um defeito no caminho sem colaboração. Num processo com raias, `generateLanedLayout`
centraliza todos os nós de uma raia na mesma linha. Quando dois ramos de um gateway caem na mesma
raia e na mesma coluna, os nós se sobrepõem.

O resultado esperado é que o `layout` desenhe a colaboração completa e siga a notação, e que o
`validate` reprove o diagrama que não estiver completo.

## Base: o que é norma e o que é convenção

A norma é a especificação OMG BPMN 2.0.2: as partes de Colaboração (piscinas e fluxos de mensagem),
de Raias e de Diagram Interchange (BPMN DI). Dela vêm estas regras:

- Todo participante da colaboração tem forma no diagrama, inclusive a piscina sem processo, que é a
  caixa-preta. Piscinas e raias horizontais levam `isHorizontal="true"`.
- A raia é uma partição da piscina. As raias ficam dentro dos limites da piscina, uma abaixo da
  outra, sem sobreposição.
- Cada elemento de fluxo fica dentro da raia que o lista em `flowNodeRef`.
- Fluxo de sequência não cruza a fronteira da piscina.
- Fluxo de mensagem liga duas piscinas diferentes. Ele vai de uma forma (piscina ou elemento) a
  outra, e as pontas ficam na borda delas.

Estas são convenções de modelagem, não norma. A skill vai segui-las e a documentação vai dizer que
são convenções:

- O fluxo corre da esquerda para a direita. Um retorno (loop) é a única seta que volta.
- Os retornos contornam os elementos, por cima ou por baixo da linha, em vez de atravessá-los.
- Uma seta não passa por cima de outro elemento, e duas setas não dividem o mesmo segmento.
- Piscinas caixa-preta ficam acima das piscinas com processo, na ordem em que aparecem na
  colaboração. Os fluxos de mensagem com elas são verticais.
- Ramos diferentes de um gateway ficam em linhas diferentes dentro da raia.

## Já decidido — não redecidir

- A camada de desenho (DI) é sempre gerada pelo script e nunca escrita à mão (`CLAUDE.md` do repo).
- O `layout` é não destrutivo: com DI existente e sem `--rebuild`, ele preserva a geometria
  (contrato de segurança do `CLAUDE.md`). Esta spec não mexe nesse caminho.
- Os planos de drill-down de subprocesso, emitidos pelo `bpmn-auto-layout`, são mantidos.
- Processo simples, sem raias e sem colaboração, continua com o `bpmn-auto-layout`.
- O algoritmo base é o do script avulso que desenhou o exercício (temporário, fora do repositório),
  que já produziu um diagrama sem cruzamentos. Os passos dele:
  - colunas pelo caminho mais longo, ignorando os retornos;
  - trilhas por ramo de gateway;
  - uma sub-linha por trilha em cada raia;
  - roteamento ortogonal com regras para gateways e retornos.

## Escopo

- Entra:
  - Geração do zero de colaboração com piscinas com processo, com ou sem raias.
  - Piscinas caixa-preta e fluxos de mensagem, inclusive os que têm ponta na piscina caixa-preta.
  - Geração do zero de processo com raias, sem colaboração, pelo mesmo algoritmo, o que corrige a
    sobreposição.
  - Novas checagens no `validate`:
    - participante, raia ou fluxo de mensagem sem forma;
    - elemento desenhado fora da sua raia;
    - raia fora da sua piscina.
  - Atualização de `SKILL.md` e `references/bpmn-reference.md`, que hoje dizem que raias e
    colaboração são cobertas.
  - Um fixture neutro com a mesma estrutura do exercício: uma piscina caixa-preta, 5 raias, retornos
    por gateway exclusivo, gateway inclusivo e 7 fluxos de mensagem.
- Fica fora:
  - Resync de diagrama com raias. Um nó novo, num arquivo que já tem desenho, ainda não é posto
    dentro da raia certa. Isso exige outra regra de posicionamento e vira a próxima spec.
  - Raias aninhadas (`childLaneSet`): quando aparecerem, o layout desenha só o primeiro nível e o
    `validate` não reprova.
  - Piscinas verticais.
  - Rótulos (`BPMNLabel`) posicionados, porque os modeladores já calculam um padrão.
  - Usar o modelo do exercício como fixture. Ele é material de estudo e o repositório da skill é
    público.

## Exemplos de aceite

- Toda piscina da colaboração aparece no diagrama, inclusive a piscina caixa-preta.
- Toda raia aparece como faixa dentro da sua piscina.
- As raias de uma piscina ficam empilhadas sem sobreposição e ocupam a altura toda da piscina.
- Cada tarefa, evento e gateway fica inteiro dentro da faixa da sua raia.
- Todo fluxo de mensagem aparece, com as pontas na borda da origem e do destino.
- Fluxo de sequência não sai da piscina do seu processo.
- Dois ramos de um gateway na mesma raia não se sobrepõem.
- Todo fluxo de sequência que não é retorno aponta para a direita.
- Nenhum fluxo de sequência atravessa uma tarefa, um evento ou um gateway.
- Gerar o layout duas vezes produz o mesmo arquivo.
- O validate reprova piscina, raia ou fluxo de mensagem sem desenho.
- O validate reprova elemento desenhado fora da sua raia.
- O validate reprova raia desenhada fora da sua piscina.
- Todo objeto de dados de uma colaboração aparece dentro da sua piscina, com a sua associação.

## Critérios de aceite

- [ ] `npm test` verde, com os testes antigos e os novos (terminal).
- [ ] O exercício do restaurante, gerado pela skill corrigida, sai com 2 piscinas, 5 raias e 7 fluxos
  de mensagem, e passa no `validate` e no `lint` (conferência manual, fora do repositório).
- [ ] `SKILL.md` e `references/bpmn-reference.md` descrevem a cobertura real e separam norma de
  convenção (leitura).
- [ ] A CI do GitHub fica verde quando o PR for aberto, num Gate à parte (CI).

## Erros e segurança

- Fluxo de mensagem com ponta inexistente (referência quebrada): o layout não desenha o fluxo, e o
  `validate` acusa a falta do desenho, em vez de passar calado.
- Fluxo de sequência entre piscinas (erro de modelagem): o layout não cria seta entre piscinas. O
  erro já aparece no parse como referência inválida.
- Nó sem raia num processo com raias: o layout cria uma faixa extra sem nome, para o nó não ficar
  fora da piscina. O `lint` já acusa esse caso ("node in no lane").
- Não há dado pessoal nem segredo envolvido.

## Foco de revisão

- Retorno entre raias diferentes, que contorna por baixo da raia de origem → teste "Nenhum fluxo de
  sequência atravessa…" no fixture do restaurante neutro.
- Gateway que recebe retorno e também fluxo vindo de outra raia → mesmo teste.
- Piscina caixa-preta com fluxos de mensagem nos dois sentidos → teste "Todo fluxo de mensagem
  aparece…".
- Arquivo que já tem DI não pode mudar de geometria sem `--rebuild` → testes existentes de
  `resync.test.mjs` e `qa.test.mjs`.
- `validate` mais rigoroso não pode reprovar os fixtures reais que hoje passam → teste existente
  "real exported fixtures validate" (`qa.test.mjs`).

## Validação

- `cd skills/bpmn && npm ci && npm test` verde.
- Nos fixtures novos, o `validate` não acusa nada.
- Na checagem de cruzamentos, nenhuma seta atravessa um elemento.

## Riscos

- O algoritmo novo pode desenhar pior que o `bpmn-auto-layout` em processos grandes com raias.
  Mitigação: o fixture `big-lanes.bpmn` (127 elementos em 5 raias, gerado por
  `evals/gen-big-lanes.mjs`) entra em todos os testes de geometria, inclusive os de sobreposição e
  de cruzamento. O `big-process.bpmn` dos evals, citado na versão aprovada, não serve: não tem raia e
  vai pelo `bpmn-auto-layout` (achado #4 da revisão). Volta: `git revert` do commit do layout.
- O `validate` mais rigoroso pode reprovar arquivos de outras ferramentas que omitem a forma da raia.
  Mitigação: a mensagem de erro diz o que falta, e o `layout --rebuild` resolve. O teste
  "a modeler-style export with pools, lanes and a boundary event on the lane border validates"
  (`qa.test.mjs`, fixture `modeler-lanes.bpmn`, escrito no formato de exportação de modelador)
  garante que um desenho válido continua aprovado. Para o evento de borda, que fica sobre a borda do
  hospedeiro, o `validate` confere só o centro dele dentro da raia.

## Plano

1. Fixtures e testes vermelhos (um commit só de teste).
2. Novas checagens no `validate`.
3. Layout de colaboração e de processo com raias em `lib.mjs`, até os testes passarem.
4. Atualizar `SKILL.md`, `references/bpmn-reference.md` e esta spec (status).
5. Revisão independente (skill `revisao`, em subagente).
6. Refazer o exercício do restaurante com a skill corrigida, no repositório de estudos.

## Notas de implementação

- Ao rodar todos os fixtures, apareceu uma regressão fora dos exemplos de aceite. Antes, o
  `bpmn-auto-layout` posicionava os objetos de dados de cada piscina. Com o layout novo, eles
  deixaram de ser desenhados numa colaboração e depois passaram a cair fora da piscina.
- A correção foi tratar objetos e depósitos de dados como itens do layout: eles ficam na coluna e
  na raia do nó que os usa, numa linha própria, e as associações são roteadas pelo mesmo roteador.
- O `nudge` passou a ignorar piscinas e raias, porque são contêineres e não obstáculos.
- Há um teste de regressão em `collaboration.test.mjs` com o fixture `collab-data.bpmn`.
- `bad-events.bpmn` (fixture de lint, com um fluxo saindo do evento de fim) continua sem desenho
  depois do `layout --rebuild`: o `validate` lista todos os elementos como sem forma, igual na
  `main`. É um processo simples, que vai pelo `bpmn-auto-layout` como antes. Fica fora desta spec.
- Efeito no resync, que a spec dizia não tocar: as mudanças no `nudge` e no `placeExtras` também
  valem para ele. A geometria existente continua igual; muda só onde entram os elementos novos.
  Numa colaboração, objetos de dados e anotações novos passam a ser desenhados no plano da
  colaboração, e um nó novo não é mais empurrado para fora das raias pelo `nudge`.
- Eventos de borda: dois na borda de baixo, dois na de cima, depois direita e esquerda, sem
  sobreposição (achado #5 da revisão; teste "boundary events sit on their host border without
  overlapping").

## Depois, com gatilho

- Resync que põe o nó novo na raia certa. Gatilho: a próxima spec, já prevista no escopo.
- Anotação de texto numa colaboração pode ficar sobre a borda de cima da piscina, e a associação
  pode dividir um trecho com um fluxo. Gatilho: um modelo real com anotação ficar ilegível.
- Com duas piscinas caixa-preta, o fluxo de mensagem da piscina de baixo atravessa a do meio.
  Gatilho: um exercício com dois participantes externos.
- Trechos curtos divididos entre setas em processos grandes, ou quando mais de três fluxos chegam
  a um mesmo evento. Hoje é custo no roteador, não proibição. Gatilho: o caso aparecer num modelo
  de estudo.
