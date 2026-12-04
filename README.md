# DSH Bots

Criado por **Giliarde**.

## Instalação rápida

Repositório: https://github.com/GiliardeRP/giliarde-dsh-bots


```sh
dsh plugin --profile web add giliarde-dsh-bots
```

Painel **Bots** na sidebar do DSH (acessível em qualquer sessão, inclusive Creator
Mode). Cada bot é um agente próprio do plugin
(loop de tool-calling sobre `ctx.llm`), com personalidade, memória, ferramentas,
workspace compartilhado e, opcionalmente, controle do desktop X11 real servido
por `Xtigervnc + XFCE`.

O relatório de entrega, evidências e limitações está em
[`docs/RELATORIO.md`](docs/RELATORIO.md).

## Novidades 2.9.1

- **versão real na sidebar**: rodapé com a versão carregada pelo backend, não apenas a versão do `package.json` em disco;
- **autoria**: link para o LinkedIn de Giliarde Reis Pereira, aberto em nova aba;
- **atualização automática**: a UI reconcilia dados ao reconectar, ao voltar para a aba e periodicamente; o SSE ganhou heartbeat;
- **sem recarga manual**: removidos os botões de “Recarregar”/“Atualizar” do topo, Runtime e Auditoria;
- **status sem falso “desatualizado”**: o indicador usa a conexão real, sem exigir acompanhamento manual;
- **rodapé alinhado ao chat**: altura acompanha o composer via `ResizeObserver`, com a mesma borda, fundo e blur, criando continuidade visual;
- **atualização separada de reinício**: recarregar dados é automático; reiniciar o processo continua sendo operação do serviço/systemd.

## Novidades 2.9

- **orçamento por tarefa** compartilhado por toda a árvore de agentes: tokens, chamadas de modelo, ferramentas de trabalho, custo, tempo ativo/espera, tentativas e agentes;
- **hierarquia dinâmica**: qualquer agente de uma tarefa pode criar/delegar subordinados dentro do orçamento e do limite de profundidade; não é preciso ser “gestor” permanente;
- **estimativa adaptativa** por complexidade, com extensão automática limitada quando há progresso comprovado;
- **pausa em `partial`/`waiting`** quando o orçamento acaba, preservando checkpoint para retomada; custo financeiro não é ampliado sem decisão humana;
- **detector de estagnação** por assinatura de ferramenta, hash de resultado e repetição de erros — sem depender de palavras da resposta;
- **entrega validada**: `PENDENTE`/`PARCIAL` não marca job/tarefa como concluído; artefatos esperados são verificados;
- **painel Runtime** com tarefas, papel derivado, consumo, limites, pausa e ampliação de orçamento;
- **API**: `GET /bots-api/runtime/tasks` e `POST /bots-api/runtime/tasks/:id/budget`.

## Novidades 1.9.2

- **run_script**: gera/edita vários arquivos em uma chamada, com saída enxuta e lista de alterações;
- **read_many**: lê até 20 arquivos em uma única chamada, com offset/limit e teto de caracteres;
- **write_many**: grava até 100 arquivos atomicamente, com validação de sintaxe por arquivo;
- **locks de arquivo**: escrita/edição usam lock justo por caminho e rename atômico, sem arquivos temporários órfãos;
- **edit ancorado**: âncora única e retorno só com diffstat/hash;
- **paralelismo de leitura**: tool calls replay-safe independentes rodam em paralelo;
- **soft cap de 12 turnos** e `metricas.jsonl` por execução;
- **servidor MCP nativo** em `/bots-api/mcp`, com autenticação Bearer, credenciais por cliente, permissões por bot/ferramenta, rate limit e auditoria;
- ferramentas MCP para listar/consultar bots, enviar mensagens, iniciar tarefas, acompanhar execuções/jobs, orientar e cancelar;
- recursos de bots e conversas; prompts para Atlas e Radar;
- tarefas MCP usam o mesmo runtime/journal da interface web;
- aba **MCP** para ativar, gerar/revogar credenciais e copiar configuração;
- **status consolidado**: removido o chip duplicado do cabeçalho; ficam o status da barra esquerda e a linha viva do chat;
- **linha de status persistente** mesmo após reload: deriva do status/execução, não só de eventos SSE;
- **“pare tudo” reconhecido** como controle explícito, cancelando as execuções e sem virar orientação;
- **`chat_reply`**: o agente fala no chat no meio da tarefa sem encerrar o turno;
- **`status_update`**: status vivo de 2–6 palavras, antes de cada etapa, atualizado no cabeçalho;
- **modo de trabalho ao lado do humano**: ack curto, status por etapa e conversa paralela sem respostas robóticas;
- **sem confirmação automática**: o bot não envia mais “Beleza, já comecei…”; ele só responde quando o humano pergunta ou quando termina;
- **Ctrl+V de imagem no campo de mensagem**: imagens da área de transferência entram como anexo pelo mesmo pipeline de upload do drag-and-drop;
- **anexo automático de entregáveis**: se a resposta final citar um arquivo de mídia servido por localhost/rede privada, ele é baixado e anexado à mensagem; `send_file` continua disponível para o agente;
- **`send_file`**: o bot anexa vídeos, imagens, PDFs e documentos diretamente no chat, com preview de vídeo e download;
- **status de delegação**: o status do bot deixa de ficar “ocioso” enquanto ele coordena jobs; mostra a atividade real;
- **painel de execução removido do chat**: o status fica no cabeçalho e no histórico do Runtime, sem poluir a conversa;
- **respostas mais naturais**: confirmação e fallback sem frases robóticas;
- **fallback de conversa**: se o modelo falhar durante uma pergunta de status, o bot responde com o estado real do runtime em vez de “falha do modelo”;
- **prompt conversacional compacto** para não competir em contexto com a execução principal;
- **conversa durante execução**: a mensagem é confirmada, a tarefa segue em background e novas mensagens são respondidas sem entrar na mesma fila de ferramentas;
- **orientações persistentes**: mensagens que não são perguntas de status entram como guidance no turno ativo e são consumidas no próximo passo;
- **painel de execução persistente** no chat com fase, atividade, heartbeat, jobs delegados e histórico expansível;
- **observabilidade durável**: métricas JSON/Prometheus, ledger de projetos/tarefas/dependências e relatório de auditoria para download;
- **reconciliação após reload/reconexão**: bootstrap e SSE usam o journal, não apenas o estado em memória do navegador;
- **heartbeat e detecção de estado obsoleto**;
- **auto aprendizado por bot**: erros de ferramentas, JSON inválido, ferramenta desconhecida e falhas de turno viram memórias deduplicadas e entram no prompt seguinte;
- checkbox **Auto aprendizado** na configuração do bot (novos bots começam desligados);
- limites `maxSteps`, tokens/hora e tokens/dia com **0 = ilimitado**;
- ferramentas de bot bloqueadas de ler/editar `state.json` e `runtime.json`, mesmo em Root;
- permissões por bot: **somente leitura**, **leitura/escrita** e **root**;
- root não pede aprovação; leitura/escrita sempre pedem em ações de risco;
- somente leitura bloqueia escrita/bash e responde o motivo;
- campo de texto cresce até 160 px, com **+**, anexo, menção e permissões dentro do input;
- **digitar com a conversa aberta já escreve no campo**, sem precisar clicar nele;
- **arrastar e soltar arquivos** no chat ou grupo já adiciona como anexo;
- anexo aparece na hora com **barra e porcentagem de upload**, sem sumir antes de carregar;
- mensagem só com anexo não mostra mais **“(anexo)”**;
- removeu o campo **Tempo máximo de resposta** da configuração;
- cards de arquivo com tipo e tamanho legível; preview de **PDF**, **áudio**, imagens e textos; vários anexos por mensagem;
- **orquestração visível**: cards agrupados por par mostram `Atlas → Pixel`, contador de mensagens, status do bot alvo e a conversa completa ao clicar; aparece nos dois chats;
- janela da conversa entre bots fica **centralizada no chat**, não no monitor;
- **status sem parar**: pergunte “em que pé está?” enquanto o bot trabalha; ele responde na hora sem interromper o turno;
- **idempotência por toolCallId**: ferramentas replay-safe repetem com segurança; ferramentas com efeito externo entram em revisão e só retomam com confirmação;
- **aprovações duráveis reidratadas**: aprovação pendente sobrevive a crash/reinício e é reutilizada pela mesma `toolCallId`, sem pedido duplicado;
- **continuação automática de jobs**: ao terminar um job assíncrono, o bot que delegou recebe o resultado e retoma o fluxo automaticamente;
- **histórico de eventos reconstruível**: intenção/resultado de ferramenta, checkpoints, aprovações, jobs, retomadas e falhas ficam no journal;
- **runtime durável**: `runtime.json` com turnos/checkpoints, jobs interbot, filas e aprovações; recuperação automática após reload;
- **delegação por jobId**: `send_bot_message` com `wait=false` retorna `jobId`; `get_bot_job` e `wait_bot_job` substituem polling;
- **aba Runtime** para ver turnos, jobs e aprovações com IDs, passo, status e erro;
- orquestrador recebe instrução para consolidar o andamento em uma resposta organizada, em vez de despejar mensagens soltas.
- **tempo de resposta visível** em cada resposta do bot;
- **mensagens do usuário compactas**, com hora no canto inferior e sem crescimento no hover;
- ações das mensagens só aparecem no hover; editar/reenviar e tentar novamente;
- seta flutuante volta ao fim do chat;
- prints pretos corrigidos, desktop mais rápido e aprovações inline.

## Recursos principais

- chat 1:1 e grupos com `@Nome` (menu ao clicar em `@`); no 1:1 o bot principal consulta o mencionado e relata a resposta; anexos de arquivos/imagens, botão de parar resposta por bot e exclusão de grupo;
- **rede de bots**: mensagens diretas entre bots fora de grupos (`send_bot_message`),
  com aba **Rede** para acompanhar;
- **bot gestor**: pode criar novos bots (`create_bot`) e conversar com eles;
- **rotinas**: tarefas agendadas por bot (todo dia, dias da semana, intervalo ou data única);
- **desktop sob demanda**: o X11 só liga quando um bot usa o computador e desliga sozinho
  após 2 minutos ocioso (ou pelo botão **Ligar desktop**); captura via `import` com single-flight, tela sem blanking e retry automático contra print preto;
- UI escura estilo estúdio, inspirada no Grok, mantendo o painel na sidebar;
- ações de mensagem ocultas até o hover: copiar/responder, **editar/reenviar** a própria mensagem e **tentar novamente** a resposta do bot; badge de duração e **Rastreamento** com timeline de modelo/ferramentas;
- **Biblioteca por chat**: imagens, textos e arquivos com filtro, busca, preview ao clicar e download direto;
- **cards nativos do DSH** com botão **↓ Baixar** direto, além de preview;
- medidor discreto de **janela de contexto** por bot;
- botão **+** dentro do campo agrupa anexo, menção, permissões e ajustes de modelo/acessos;
- campo de texto cresce até 160 px, com **+** e enviar dentro da mesma caixa; seta flutuante volta ao fim do chat; digitar com a conversa aberta já preenche o campo, sem clique;
- **Aprovações inline no chat** com botões Aprovar/Negar; resposta do bot sem scroll interno;
- **status ao vivo** no indicador de digitação: entendendo pedido, executando comando, processando resultado, usando desktop, com tempo decorrido — sem gastar tokens;
- **níveis de permissão por bot** no menu **+ → Permissões**: somente leitura, leitura/escrita ou root com validação de senha sudo. Root desativa aprovações; leitura/escrita sempre pedem aprovação para ações de risco. A checagem é por ferramenta, não é sandbox de kernel; root permite `sudo` e deve ser usado com cuidado.
- **delegação de aprovação por thread**: ao aprovar, o humano pode limitar ao chamado (`scope: "call"`, padrão) ou liberar o mesmo ferramenta+risco para os descendentes daquela thread (`scope: "thread"`, válido por 24 h). A concessão é auditada e nunca é criada por um bot.

## Migração para 1.8.x

- Faça backup de `~/.dsh/bots/state.json` e `runtime.json` antes.
- O runtime mantém o `runtime.json`; não há migração destrutiva do `state.json`.
- Aprovações pendentes antigas são restauradas na aba Runtime e podem ser aprovadas/negadas; a mesma `toolCallId` reutiliza o pedido.
- Turnos antigos sem journal começam do zero no próximo pedido; turnos novos são recuperáveis.
- Se `runtime.json` estiver corrompido, o plugin o renomeia para `runtime.json.corrupt-*` e começa com journal vazio, sem apagar o estado dos bots.

## Eficiência de arquivos

Primitivas novas:

- `run_script` — scaffolding/edição em lote via bash ou Python;
- `edit` — âncora única + substituição, com diffstat e hash;
- `write_many` — mapa de arquivos, validação `.js/.py/.json` e gravação atômica;
- leituras replay-safe independentes podem rodar em paralelo.

O runner grava `~/.dsh/bots/metricas.jsonl` com `turnId`, passos, duração, tokens, arquivos tocados e nível usado (0 a 3). O controle principal agora é o **orçamento por tarefa** (tokens, chamadas de modelo, ferramentas, custo, tempo ativo/espera, tentativas e agentes). O contador de passos permanece apenas como métrica e proteção secundária opcional (`hardMaxSteps`); `legacyStepLimit: true` restaura o soft cap antigo para compatibilidade.

## Runtime durável

O runtime grava `~/.dsh/bots/runtime.json` separado do `state.json`:

- **turnos** com `turnId`, `parentTurnId`, `jobId`, status, passo, deadline, uso e trace;
- **checkpoint** da conversa após cada rodada e **intenção antes de cada ferramenta**;
- **ledger de toolCallId** com `replaySafe` por ferramenta;
- **jobs interbot** com `jobId`, estados `queued/running/completed/failed/cancelled/interrupted` e resultado;
- **filas** de turnos e **aprovações**;
- recuperação automática de turnos interrompidos no próximo boot;
- **eventos** com `turnId/jobId/approvalId` para reconstrução;
- **aprovações** restauradas e reutilizadas por `turnId + toolCallId`;
- **continuação automática** de jobs assíncronos no bot delegante;
- unload do plugin aborta o trabalho ativo, mas preserva checkpoint e fila para retomada.

Ferramentas novas:

- `send_bot_message` com `wait=false` retorna `jobId`;
- `get_bot_job` consulta;
- `wait_bot_job` espera com deadline;
- `cancelJob` via API `/bots-api/jobs/:id/cancel`;
- retomada manual: `POST /bots-api/runtime/turns/:id/resume` com `{force:true}` quando o checkpoint é de ferramenta com efeito externo.

Limites efetivos:

- turno: `bot.turnTimeoutMs` ou `turnTimeoutMs` (10–1800 s);
- orçamento por tarefa: `taskBudget` (tokens, modelos, ferramentas, custo, tempo, agentes), com extensão automática limitada e concessão manual;
- `maxSteps`/`hardMaxSteps`: proteção secundária opcional; não interrompe tarefas por padrão;
- `legacyStepLimit` + `turnSoftCap`: compatibilidade explícita com o controle antigo;
- tokens/hora e tokens/dia: 0 = ilimitado;
- bash/tool: `toolTimeoutMs` (máx. 600 s);
- aprovação: segue o deadline do turno + 60 s de margem;
- interbot aguardando: `interbotTimeoutMs`;
- fila por bot: `maxQueuedTurnsPerBot` (padrão 50);
- concorrência por bot: `maxConcurrentTurnsPerBot` (padrão 1; use 2+ para rodar turnos do mesmo agente em paralelo);
- atualizações de status/chat: `maxCommunicationPerTurn` (padrão 20; não entram no orçamento de ferramentas);
- lock do desktop: `lockWaitTimeoutMs`;
- lock de arquivo: `fileLockTimeoutMs` (padrão 120 s).

Testes isolados:

```sh
npm test
```

Os testes cobrem conclusão com trace, delegação por `jobId`, aprovação persistida/restaurada, unload/reload com retomada, cancelamento de fila, cancelamento de job dependente, concorrência sem mistura, timeout de aprovação, limite de fila, idempotência por `toolCallId`, continuação automática de job, 20 turnos simultâneos, jobs encadeados, falha de ferramenta e reinícios repetidos.

A aba **Runtime** mostra turnos, jobs, aprovações, eventos e botão **Retomar**. Endpoints: `GET /bots-api/runtime`, `GET /bots-api/runtime/events?turnId=...`, `POST /bots-api/runtime/turns/:id/resume`.

## Instalação

Instale este diretório como bundle no perfil atual pelo Plugin Manager. O patch
`cordis.patch.yml` insere a linha Host `bots`; o `dsh.client` do `package.json`
carrega a UI.

### Para outras pessoas

Pré-requisitos: DSH `>= 0.2.1-rc.2`, Linux com X11, `Xtigervnc`, XFCE,
`xdotool`, ImageMagick (`import`/`convert`), `xset` e um Chrome/Chromium. O
desktop é opcional: sem ele o painel, chats, grupos, rede e rotinas funcionam.

Opção A — tarball (sem registry):

1. Gere o pacote com `npm run build:public` (cria `dist/giliarde-dsh-bots-1.9.2.tgz`).
2. Envie o `.tgz`.
3. No DSH da outra pessoa: `dsh plugin --profile web add /caminho/giliarde-dsh-bots-1.9.2.tgz`
   ou Plugin Manager → instalar bundle → caminho do `.tgz`.
4. Configurar `browserCommand`/`display` só se o desktop for usado.

Opção B — npm público (sem escopo):

1. Crie conta em npmjs.com e rode `npm login`.
2. `npm publish ./dist/giliarde-dsh-bots-1.9.2.tgz --access public`.
3. Outra pessoa instala com `dsh plugin --profile web add giliarde-dsh-bots`.

O pacote não contém dados de bots, prints ou credenciais; tudo fica em
`~/.dsh/bots` na máquina que roda o DSH. Não instale em máquina não confiável:
bots podem executar shell e controlar o X11.

## Autor

**Giliarde** — criador e mantenedor. O nome está em `package.json`, `LICENSE`,
`AUTHORS.md` e no README do pacote.

## Dados

Tudo fica em `~/.dsh/bots`:

- `state.json` — bots, grupos, mensagens, rotinas, rede inter-bot, auditoria, ações;
- `artifacts/` — prints antes/depois para replay;
- `workspaces/shared` — diretório compartilhado por todos os bots (para colaboração).

## Desktop

O desktop é **sob demanda**: abre quando um bot adquire o lock do computador e
fecha após 120 s sem uso. Também pode ser ligado manualmente na aba **Desktop**.
O plugin usa um X11 gerenciado (`Xtigervnc` + `startxfce4` + D-Bus da sessão).
Se `display` estiver configurado, ele se anexa a esse `DISPLAY`. O mouse/teclado
são enviados por `xdotool`; a tela é capturada por `import` (ImageMagick) com single-flight. O Chrome
é `browserCommand`, depois `DSH_BOTS_BROWSER`/`CHROME_PATH`, o Chrome do OpenClaw
em `~/.openclaw/...` quando existir, ou `google-chrome`.

## Conversa contínua

Uma mensagem nova com uma execução ativa não entra na fila do turno principal. Ela é respondida pela lane conversacional (sem ferramentas) e, quando é uma orientação, fica registrada como `guidance` do turno em andamento. O runner consome essa orientação no próximo passo, sem cancelar, reiniciar ou duplicar a tarefa.

A confirmação inicial é um ack após ~1,2 s, para não poluir conversas rápidas. O painel acima do chat mostra a execução persistida: atividade, fase, heartbeat, jobs delegados, stale e timeline. Após reload, o frontend busca `executions` no bootstrap e reconcilia o estado com o journal. Mensagens de controle explícitas (`pare`, `pause`, `cancele`) têm efeito imediato e não são silenciosas.

Limitação atual: um pedido realmente independente enviado durante a execução entra como orientação/contexto; ele não abre automaticamente uma segunda execução paralela do mesmo bot.

## Auto aprendizado

Quando `autoLearn` está ligado no bot, cada erro observável gera uma memória estruturada:

- estágio (`tool` ou `turn`), ferramenta, erro redigido e dica de correção;
- fingerprint do erro para **não duplicar** a mesma lição;
- contador de repetições (`hits`) e data da última ocorrência;
- auditoria `auto-learn` e evento `memory.auto_learn`;
- as últimas lições automáticas entram no system prompt junto das memórias manuais.

Cancelamentos humanos, unload, kill switch e bot pausado não viram lição. O aprendizado é uma instrução persistente; não é uma garantia de que o modelo nunca repetirá o erro.

## MCP

Documentação completa: [`docs/MCP.md`](docs/MCP.md).

Ative na aba **MCP**, gere uma credencial e use o endpoint:

```text
http://SEU_HOST:3080/bots-api/mcp
Authorization: Bearer mcp_...
```

O cliente vê apenas os bots/ferramentas permitidos. `send_message` retorna imediatamente `executionId` e `conversationId`; o trabalho roda em background no mesmo runtime dos bots. Use `get_execution`, `get_job`, `list_jobs`, `send_guidance`, `get_messages`, `get_result` e `cancel_execution`. Conversas MCP são isoladas por cliente; execuções da interface web também podem ser consultadas para bots permitidos. O servidor não expõe shell, arquivos ou administração.

Exemplo Claude Desktop (via `mcp-remote`):

```json
{
  "mcpServers": {
    "dsh-bots": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://SEU_HOST:3080/bots-api/mcp",
        "--header", "Authorization: Bearer SEU_TOKEN"]
    }
  }
}
```

## Proteção da configuração entre bots

Ferramentas de agente bloqueiam referências diretas a `state.json` e `runtime.json` do diretório `.dsh/bots`, inclusive em Root. A checagem ocorre antes de executar bash, leitura, escrita ou edição. Isso fecha o caminho trivial de um bot alterar a configuração ou o histórico de outro por ferramenta, mas **não é isolamento de kernel**: um script executado pelo mesmo usuário do sistema ainda pode abrir esses arquivos. Para isolamento real, seria necessário executar as ferramentas em outro usuário/sandbox. Root continua sendo poder total sobre a máquina e deve ser concedido com cuidado.

## API

Rotas autenticadas pelo cookie do DSH em `/bots-api`; eventos em
`/bots-api/events` (SSE) e `/bots-api/desktop/stream` (SSE de frames).
