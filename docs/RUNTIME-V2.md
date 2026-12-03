# Runtime v2 — estado da reengenharia

Baseline: backend 1.9.2 + frontend híbrido, branch `feat/runtime-v2`.

## Concluído
- Etapa 0 (`v2.0.0`): harness mock, instrumentação, testes de baseline.
- Etapa 1 (`v2.1.0`): JobRegistry, máquina de estados, idempotência, resolução canônica, validação de conclusão/artefatos, migração de jobs legados.
- Etapa 2 (`v2.2.0`): inbox/outbox SQLite (`node:sqlite`, WAL), dedupe, ACK, retry/backoff, wake, transação atômica job+outbox.
- Etapa 3 (`v2.3.0`): mailbox SQLite vira a entrada durável de todo `runTurn` (sequência, claim atômico, ciclo de vida, cancelamento e recuperação); scheduler concorrente por agente via `maxConcurrentTurnsPerBot` (padrão 1); steer persistido por execução com estados `pending`/`applied` e confirmação no chat.
- Etapa 4 (`v2.4.0`): `threadId` persistido por turno (chat, grupo, rotina, MCP e continuidade de job); contexto de thread/tarefa em SQLite injetado no prompt; memórias com escopos `global`/`thread`/`task`; registro de artefatos por thread/tarefa/job.
- Etapa 5 (`v2.5.0`): matriz explícita de capabilities `read`/`write`/`root` com o mesmo contrato anterior; endpoint de capabilities; aprovação delegável por thread mediante ação explícita do humano (`scope: "thread"`), com vínculo `threadId`/`parentTurnId`, auditoria e concessões persistidas.
- Etapa 6 (`v2.6.0`): log de eventos em SQLite com `seq` monotônico, separação interno/stream, SSE com `id`, replay por `Last-Event-ID` e paginação `after`/`before`/`limit`/`turnId`/`jobId`/`type` em `/bots-api/runtime/events`.
- Etapa 7 (`v2.7.0`): `read_many` em lote; locks justos por arquivo (`fileLockTimeoutMs`), escrita e edição atômicas por rename; compactação determinística do contexto antigo em `summary`, mantendo os últimos 8 passos.
- Etapa 8 (`v2.8.0`): ledger persistente de projetos/tarefas/dependências derivado dos jobs interbot; métricas JSON e Prometheus; relatório de auditoria; aba Runtime com projetos, tarefas, dependências e download do relatório.

## Pendente pós-v2
- Remover o espelho JSONL de compatibilidade e concluir a migração total do journal para SQLite.
- Ampliar a matriz de contratos T5–T70 além dos testes atuais.
- Endurecimento de segurança além da política de ferramentas.
- Observabilidade e testes de carga.

## Decisões
- SQLite via `node:sqlite`; `engines.node >=22.5.0`.
- A concorrência por agente é opt-in (padrão 1) para preservar o comportamento existente; cada turno continua com seu próprio controller, checkpoint e linha de mailbox.
- Cancelar um turno marca a linha do mailbox como `cancelled`; concluir um turno nunca sobrescreve esse estado.
- A lane de conversa durante tarefa não cria turno nem mailbox; ela apenas responde e registra a orientação no turno ativo.
- Contexto e memórias são aditivos ao prompt; personalidade, dados e configurações dos agentes não mudam. Memória sem escopo continua global.
- O contexto guarda somente os últimos 8 passos e trechos truncados, para não inflar o prompt.
- Root continua sem aprovações e com todas as capacidades; a única exceção é o guard textual de `state.json`/`runtime.json` do DSH.
- Uma concessão de aprovação só nasce quando o humano escolhe `scope: "thread"`; o padrão continua sendo um único chamado.
- O log mantém no máximo 50 000 eventos; o replay SSE reenvia até 5 000 eventos por reconexão e o cliente deduplica por `seq`.
- O contexto compacta o excedente em um resumo de até 2 400 caracteres; os últimos 8 passos ficam estruturados. A compactação é local e determinística, sem chamada extra ao modelo.
- Locks são por processo do plugin; `run_script` e `bash` podem escrever fora desse controle, como antes.
- O ledger nasce dos jobs e threads existentes; não altera a ordem de execução nem cria dependências bloqueantes.
- Métricas Prometheus ficam em `/bots-api/metrics?format=prometheus`; o relatório de auditoria em `/bots-api/reports/audit`.
- Eventos internos (`stream=0`) entram no histórico/paginação; somente eventos de stream usam `id` SSE e replay.
- Prompts, dados e configurações dos agentes não são alterados.
- JSONL legado permanece como espelho de compatibilidade durante a migração.
