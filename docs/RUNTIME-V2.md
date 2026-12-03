# Runtime v2 — estado da reengenharia

Baseline: backend 1.9.2 + frontend híbrido, branch `feat/runtime-v2`.

## Concluído
- Etapa 0 (`v2.0.0`): harness mock, instrumentação, testes de baseline.
- Etapa 1 (`v2.1.0`): JobRegistry, máquina de estados, idempotência, resolução canônica, validação de conclusão/artefatos, migração de jobs legados.
- Etapa 2 (`v2.2.0`): inbox/outbox SQLite (`node:sqlite`, WAL), dedupe, ACK, retry/backoff, wake, transação atômica job+outbox.
- Etapa 3 (em andamento): mailbox SQLite com sequência/claim atômico, classificador determinístico e roteamento de status/steer/cancel no `sendDirect`.

## Pendente
- Scheduler concorrente por agente; mailbox como entrada única.
- Steer persistido por execução e confirmação de aplicação.
- Contexto por tarefa/escopo de memória.
- Capabilities compatíveis com `read/write/root`.
- SSE com IDs/replay.
- Ferramentas compostas/locks.
- Observabilidade e testes de carga.

## Decisões
- SQLite via `node:sqlite`; `engines.node >=22.5.0`.
- Prompts, dados e configurações dos agentes não são alterados.
- JSONL legado permanece como espelho de compatibilidade durante a migração.
