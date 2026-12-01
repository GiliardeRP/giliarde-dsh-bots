# Servidor MCP do DSH Bots

O DSH Bots expõe um servidor **MCP Streamable HTTP** em:

```text
/bots-api/mcp
```

Ele usa o mesmo runtime, journal, filas, jobs, memórias e permissões dos bots. Não existe segundo runner.

## Ativação

1. Abra a aba **MCP** no painel.
2. Clique em **Ativar**.
3. Crie uma credencial com nome e escopo:
   - `bots: *` ou IDs separados por vírgula;
   - `tools: *` ou ferramentas separadas por vírgula.
4. Copie o token `mcp_...` mostrado uma única vez.
5. Use `Authorization: Bearer <token>`.

O token é armazenado apenas como hash. Revogar remove o acesso imediatamente.

## Endpoint e autenticação

```http
POST /bots-api/mcp
Authorization: Bearer mcp_...
Content-Type: application/json
```

Sem cookie do DSH; a autenticação do endpoint é o token MCP. Limite: 120 requisições por minuto por cliente.

## Ferramentas

- `list_bots` — bots permitidos, descrição, status e execução atual.
- `get_bot` — detalhes e execução de um bot.
- `send_message` — envia mensagem, inicia execução em background e retorna `executionId` + `conversationId`.
- `get_execution` — estado, atividade, resultado e erro.
- `list_executions` — execuções recentes dos bots permitidos.
- `get_job` / `list_jobs` — jobs interbot.
- `send_guidance` — nova orientação no turno ativo, sem reiniciar.
- `cancel_execution` — cancela somente a execução indicada (respeitando permissão).
- `get_messages` — histórico da conversa MCP do próprio cliente.
- `get_result` — resultado e mensagens/entregáveis da execução.

`send_message` não bloqueia. Faça polling de `get_execution`; quando `completed`, use `get_result` e `get_messages`.

## Recursos

- `dsh://bots`
- `dsh://bots/<botId>`
- `dsh://executions/<executionId>`
- `dsh://conversations/<conversationId>` (somente do cliente)

## Prompts

- `atlas-production` — inicia uma produção audiovisual pelo Atlas.
- `research` — pede uma pesquisa ao Radar.

## Isolamento

- conversas MCP são separadas por `clientId + botId` e não vazam para outro token;
- mensagens e execuções aparecem na interface web, com metadados do cliente MCP;
- execuções iniciadas pela web podem ser consultadas por um cliente com acesso ao bot;
- operações administrativas, shell, arquivos e ferramentas internas não são expostas.

## Exemplo Claude Desktop

```json
{
  "mcpServers": {
    "dsh-bots": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote", "http://SEU_HOST:3080/bots-api/mcp",
        "--header", "Authorization: Bearer SEU_TOKEN"
      ]
    }
  }
}
```

## Segurança

- tokens individuais, hash em disco, exibição única e revogação;
- permissões por bot e por ferramenta;
- limite de taxa e validação de JSON-RPC;
- auditoria de chamadas MCP;
- não há acesso a shell, filesystem bruto ou endpoints administrativos pelo MCP;
- mantenha o endpoint atrás de HTTPS/tailnet e não compartilhe tokens.

## Limitações atuais

- o transporte é Streamable HTTP com respostas JSON; notificações assíncronas por SSE não são usadas — o cliente consulta `get_execution`;
- a configuração de permissões por bot/ferramenta é feita por IDs no formulário;
- não há OAuth; a autenticação é por bearer token;
- a UI ainda não mostra um histórico dedicado de chamadas MCP, apenas a auditoria geral.
