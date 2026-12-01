# Equipe de vídeo — configuração aplicada em 2026-12-01

## Runtime

- `interbotDepth: 8` (era 3). Definido em `cordis.patch.yml` e no default do plugin (`index.js`). A UI não mostra esse campo; o valor lido pode ser conferido em `GET /bots-api/bootstrap` → `runtime.interbotDepth`.
- Teto de turno: **3.600.000 ms (60 min)** em todos os sete bots (era 1.800.000).
- `turnSoftCap: 12`, `maxSteps=0` continua ilimitado.
- Checkpoint de 80% por tempo ainda **não** foi implementado; o teto maior evita o kill de 30 min do TTS.
- `metricas.jsonl` em `~/.dsh/bots/metricas.jsonl`.

## Permissões

- Atlas, Radar, Vox, Prisma, Pixel, Beat e Forge: **Root**.
- Não há cartão de aprovação humana para tools de produção dos especialistas.
- Especialistas Root têm bloqueio duro no runner para `rm_force`, `system_config`, `package_install` e `outbound_message`: a ação é negada e o especialista deve levar ao Atlas. O Atlas decide e executa.
- Continua proibido a qualquer bot acessar `.dsh/bots/state.json`/`runtime.json`.
- Nenhuma alteração na biblioteca do OpenClaw; não foi pausada nem sobrescrita.

## Jobs

- Job com `result` vazio agora termina `failed`.
- `expectedArtifact=true` exige linha de contrato `OK <path> <bytes> <md5>` e valida tamanho + md5; `PARCIAL` também termina `failed`.
- Job não recebe continuação automática quando o resultado é `STATUS DONE`, `PRONTO` ou um contrato `OK` validado.
- `send_bot_message` aceita `expectArtifact: true`; Atlas usa para produção.

## Prompts

Os prompts foram alterados preservando o corpo original e anexando o contrato de autoridade. O Atlas teve a §11 completada e ganhou §12–§15 (autoridade, modos, pipeline, entrega).

- Backup dos prompts anteriores: `/home/king/.dsh/bots/backups/20261201-233143/state.json`
- Diff completo: [`docs/team-prompts-20261201.diff`](team-prompts-20261201.diff)

## Pendências

- Publicação npm: não feita; aguarda aprovação do link.
- Checkpoint em 80% do tempo: não implementado.
- Ensaio real Pixel/Forge: não executado para não iniciar produção.
