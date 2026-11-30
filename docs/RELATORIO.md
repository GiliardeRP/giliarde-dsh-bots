# Bots no DSH — relatório das fases 1–4

Data: 2026-11-24. Perfil: `web`. Bundle: `@local/dsh-bots` (instalado e ativo).

## O que foi entregue

### Fase 1 — painel + CRUD + chat 1:1
- Painel **Bots** na sidebar (o ajuste posterior removeu a aba da conversa; `Chat` e `Trajectory` continuam intactos).
- CRUD de bots, avatar gerado ou upload, personalidade/system prompt, modelo do DSH, autonomia, uso do computador, limites de passos e tokens, pausar/retomar, duplicar, apagar, exportar/importar JSON.
- Chat 1:1 em tempo real (SSE), histórico, status, memória persistente.
- **+ no composer**: menu rápido para modelo, esforço de raciocínio (`low`/`medium`/`high`) e acessos (computador, gestor, acesso total sem confirmações).
- **Tempo máximo de turno configurável por bot** na aba Configuração (10–1800 s).
- **Aprovações inline**: o pedido de risco aparece como card no chat do bot/grupo, com **Aprovar** e **Negar**; a resposta do bot não tem scroll interno.
- **Status ao vivo**: o indicador de digitação mostra a tarefa atual e o tempo decorrido (`entendendo o pedido`, `executando comando · 1/20`, `processando resultado`, `usando o desktop`), derivado dos eventos de status existentes. Sem chamadas extras ao modelo.
- **Permissões por bot**: botão escudo ao lado do @ com **somente leitura**, **leitura/escrita** e **root**. Leitura bloqueia bash/escrita/controle do desktop e responde que não pode escrever; escrita bloqueia escalada sudo; root desativa aprovações de risco e permite sudo. Root valida sudo sem senha ou pede a senha e mantém o cache. A senha não é persistida nem auditada. É uma política de ferramentas, não um sandbox de kernel; comandos normais de usuário ainda dependem das permissões do Linux.
- **Mensagens**: copiar, responder, editar/reensar a própria mensagem e **tentar novamente** a resposta do bot; ações com contraste sempre visível; badge de duração com **Rastreamento** (timeline de chamadas de modelo/ferramentas, tokens, duração, erros).
- **Biblioteca por chat**: aba em cada bot e grupo listando imagens, textos e arquivos; filtro, busca, preview ao clicar e botão **Baixar** direto (textos viram `.txt`; imagens/arquivos usam `attachment`).
- **Janela de contexto**: medidor discreto no cabeçalho do bot (`ctx usado/janela`), com barra e cor de alerta.
- Runner backend próprio, fora da requisição HTTP: sobrevive a reload da página.

### Fase 2 — grupos
- CRUD de grupos, membros, tema, modo `só quando eu falar` / `conversa livre`, velocidade, limite de mensagens, orçamento de tokens.
- **@menção / nome do bot**: quando o humano menciona um ou mais bots, somente esses respondem, uma vez cada, sem os outros entrarem na conversa. O botão `@` abre um popup visível ancorado logo acima do composer, com avatar, nome e descrição; setas ↑↓ navegam, Enter/Tab escolhem e Esc fecha. Chips fixos removidos.
- **Anexos**: botão de clipe no composer, upload de até 5 arquivos de 10 MB, preview/imagem ou link para download; o bot recebe o caminho do arquivo para ler com `read`.
- **Parar resposta por bot**: botão `Parar` no chat 1:1, botão `Parar` no indicador “digitando…” e botão de stop em cada membro ativo no cabeçalho do grupo. O botão global **Parar tudo** só aparece com bot/grupo processando; `Pausar bot`/`Pausar conversa` são separados.
- **Apagar grupo**: botão `Apagar` no cabeçalho do grupo, com confirmação; remove o grupo e todo o histórico de mensagens. Os bots participantes não são apagados.
- Chat estilo WhatsApp: avatar, nome, hora, reply/citação, @menções, “digitando…”.
- Orquestrador: prioriza menção/resposta, evita monopólio, permite PASS, e usa o bot mais relevante.
- Proteções: limite de mensagens seguidas, limite de tokens, detecção de repetição e pausa automática.
- Controles: pausar/retomar, “parar tudo”, ajustes.
- Workspace compartilhado entre os bots, para um ler o arquivo que o outro escreveu.

### Fase 3 — computer use X11
- Desktop gerenciado `Xtigervnc :99 + XFCE` (mesmo caminho do OpenClaw), ou anexa a um `DISPLAY` configurado.
- Ferramentas: `computer_screenshot`, `computer_mouse`, `computer_type`, `computer_key`, `computer_scroll`, `computer_open_app`, `computer_windows`, `computer_wait`, `computer_release`.
- Coordenadas da imagem 1280×720 convertidas para a tela real (1920×1080).
- Lock com fila FIFO, status “aguardando o computador”, timeout e heartbeat.
- Tela ao vivo no DSH via SSE, com overlay do último clique.
- **Controle interativo pelo navegador**: ao assumir o controle, cliques, arrastar, scroll, teclado e texto vão para o X11 real, com coordenadas convertidas da imagem para a tela. A tela se ajusta à altura da janela, sem corte.
- Assumir controle / devolver aos bots.
- Pausa automática por atividade humana de mouse (polling) e teclado (XI2 raw, quando disponível).
- **Skill padrão dos bots**: modo caveman/econômico embutido no system prompt (curto, fatos técnicos intactos, sem carregar dados à toa); se faltar dado, o bot pede `@OutroBot` no grupo, usa `send_bot_message` ou pergunta ao humano.
- **Desktop sob demanda**: inicia no primeiro uso real e para após 120 s ocioso; a aba desktop mostra “desligado” e o botão **Ligar desktop**.
- Auditoria de ferramentas e ações, com prints antes/depois.
- Aprovações configuráveis para ações de risco (`sudo`, remoção, sistema, envio externo, instalação).
- Kill switch global: aborta turnos, nega aprovações, pausa grupos e libera o desktop.

### Fase 4 — rede de bots, gestor, rotinas e UI
- **Mensagens diretas entre bots, fora de grupos**: qualquer bot tem `send_bot_message` e `list_bots`; com `wait=true` recebe a resposta na própria tool. A aba **Rede** mostra o histórico `De → Para`.
- **Bot gestor**: checkbox “Pode gerenciar outros bots” na configuração. Um gestor tem a tool `create_bot` e pode criar, listar e conversar com novos bots. Bots criados registram `createdBy`.
- **@ fora do grupo**: no chat 1:1, o bot principal recebe o pedido, compõe uma mensagem para o bot mencionado, envia, espera a resposta e responde ao humano citando `Nome respondeu: ...`. O bot mencionado não posta direto no chat; a conversa entre eles aparece na aba **Rede**.
- **Rotinas por bot**: aba **Rotinas** para criar tarefas em “todo dia”, “dias da semana”, “a cada intervalo” ou “data única”, com horário e fuso do navegador. O runner checa a cada 20 s, executa com as ferramentas do bot e posta o resultado no chat 1:1. Rotinas persistem e sobrevivem a reload.
- **Desktop sob demanda**: a aba Desktop não liga mais o X11. Ele inicia apenas quando um bot usa o computador (ou no botão **Ligar desktop**) e desliga sozinho após 120 s ocioso.
- **UI redesenhada**: tema escuro de estúdio inspirado no Grok, com cards, avatares com anel, bolhas, fundo pontilhado, menu de menção, anexos, abas Rede/Rotinas, botão **+** de ajustes rápidos, ações de mensagem e tipografia mais limpa.
- **Distribuição**: bundle portátil, sem caminhos absolutos, `npm run pack` gera `dist/local-dsh-bots-1.1.0.tgz`; licença MIT. Publicação npm exige trocar escopo e `private:false`.
- **Ajustes rápidos**: trocar modelo, esforço e acessos no meio da conversa; `Acesso total` desliga as confirmações de risco do bot (com aviso na UI).


## Evidências de teste

- 5 bots no perfil de teste; conversa 1:1 e grupos ativos.
- `@Nina` no chat 1:1 do Atlas: só Nina respondeu; a mensagem apareceu na aba Rede.
- Atlas (gestor) criou o bot Scout com `create_bot` e recebeu a resposta dele com `send_bot_message wait=true`.
- Rotina “Teste rotina” (a cada 60 s) executou e postou “rotina ok.” no chat do Atlas.
- Aba Desktop abre com “Desktop desligado”; um screenshot pedido à Pix ligou o X11; após ociosidade ele desligou.
- UI escura: Bots, Grupos, Rede, Rotinas e Desktop sem erros de console.
- Grupo modo menção: sem menção não responde; com `@Nina` responde.
- Grupo conversa livre com `@Nina`: **somente Nina respondeu**, uma vez.
- Botão “Parar” interrompeu a resposta da Pix; status voltou para ocioso e o audit registrou `stop`.
- Botão “Apagar” removeu um grupo de teste pela UI; o grupo sumiu da lista e o backend confirmou a exclusão.
- Pix abriu o Chrome em `example.com`, tirou print e voltou no grupo com a imagem.
- Dois bots disputando o desktop: Rex obteve o lock, Pix ficou na fila #1 e depois assumiu.
- Kill switch: todos pausados e lock liberado; “Retomar tudo” voltou ao normal.
- Aprovação: `sudo -n true` ficou pendente; aprovado pela UI/API e executado.
- Atividade humana: mouse externo durante o lock pausou o bot e passou o controle para o humano.
- Controle humano pelo navegador: clique no menu “Aplicações” abriu o menu no X11 real e `Esc` fechou; a tela ficou inteira (1066×600) sem corte.
- Rotina: criada pela UI em “todo dia 09:00” e executada pelo runner; resultado postado no chat.
- Menções: popup abriu 4 bots; ↓ mudou seleção; Enter inseriu `@teste boot 2`; Esc fecha.
- Biblioteca: Atlas listou 5 itens; clicar abriu preview de texto/imagem; download direto funcionou; grupo também listou 5.
- Aprovação: pedido `sudo -n true` apareceu no chat com Aprovar/Negar; Negar removeu o card; resposta sem `max-height`.
- Status ao vivo: sequência observada `entendendo o pedido` → `executando comando · 1/20` → `processando resultado · 8s`.
- Permissões: menu abriu ao lado do @; leitura/escrita e root foram aplicados; root sem senha usou sudo em cache; com root, `sudo -n true` não pediu aprovação; voltou para leitura/escrita.
- Cards nativos do DSH ganharam **↓ Baixar**; zip de 2,5 MB baixou direto.
- Relay 1:1: `@Nina` no chat do Atlas gerou mensagem Atlas→Nina, resposta Nina→Atlas e resposta final do Atlas citando Nina; nenhum autor Nina apareceu no chat direto.
- Gestor: create_bot + send_bot_message wait=true retornou a resposta do bot criado.
- UI: painel, modais de novo bot/grupo, configuração, memória, auditoria e desktop ao vivo sem erros de console.
- Menu **+**: troca de esforço para `high` e acesso total refletiu na API; modelo também listado pelo catálogo do DSH.
- Rastreamento: resposta de 1,2 s/228 tokens gerou badge e timeline no modal.
- Contexto: medidor exibiu `ctx 228/1,0M` no cabeçalho do Atlas.
- Tarball: `dist/local-dsh-bots-1.1.0.tgz`, 73 kB, 18 arquivos.

## Limitações conhecidas

1. **Clique sintético no conteúdo de páginas do Chrome**: neste X11/TigerVNC, cliques XTEST funcionam no painel/UI do Chrome e em apps XFCE, mas o conteúdo renderizado do Chrome não respondeu a cliques sintéticos. O fallback por teclado (`Ctrl+L`, digitar URL, `Enter`, `Tab`/`Shift+Tab`) funciona e está no system prompt dos bots. O mouse continua disponível para o restante do desktop.
2. **Não há monitor físico**: o desktop é o X11 gerenciado (`:99`), igual ao caminho do OpenClaw.
3. **Atividade humana por teclado**: implementada via `xinput test-xi2`; o teste com teclado sintético (XTEST) não gerou evento. Mouse foi validado.
4. **Replay**: os prints antes/depois e ações são gravados e visualizáveis; um player de replay passo a passo completo fica para uma fase futura.
5. **Tela própria por bot** (Xvfb por bot) não foi implementada; fica para uma fase futura opcional.
8. **Rotinas**: o fuso é o do navegador no momento da criação; se o bot for usado em outra máquina, revise o fuso na rotina.
6. O painel Bots é global (sidebar), não apenas em Creator mode.
7. O composer principal do DSH continua visível na conversa; o composer do painel Bots é o usado para falar com bots/grupos.

## Como testar

1. Abra o item **Bots** na sidebar.
2. Crie bots com “Novo bot”; converse no 1:1.
3. Em **Grupos**, crie um grupo, escolha os bots e mande um tema; use os chips `@Nome` para chamar só um bot.
4. Peça a um bot com computer use: “abra o Chrome e pesquise X”; veja **Desktop** ao vivo e o print na resposta.
5. Em **Desktop**, clique **Assumir controle**, interaja na imagem e depois **Devolver aos bots**.
6. Em **Rede**, veja mensagens entre bots; peça a um bot gestor para criar outro bot.
7. Em **Rotinas**, crie uma tarefa “todo dia 09:00” e acompanhe o resultado no chat.
8. Abra **Auditoria** para ver ferramentas, aprovações e ações.
9. Use **Parar tudo** e confirme que bots/grupos param e o desktop é liberado.


## Desktop — desempenho e prints pretos

- Captura trocada de `xwd | convert` para `import` direto: ~0,06 s contra ~0,11 s por frame.
- Stream sem sobreposição (`frameBusy`) a cada 300 ms; antes o intervalo de 480 ms podia empilhar capturas.
- Captura de auditoria antes da ação virou JPEG 960px; antes era PNG 1920px.
- `xset s off`/`noblank` no início, `xset s reset` periódico e retry quando o JPEG tem menos de 8 KB, cobrindo tela apagada.

- **Composer**: campo cresce até 160 px; `+` dentro do input agrupa anexo, menção, permissões e ajustes; botão enviar fica dentro da caixa; botão flutuante de seta volta ao fim depois de rolar para cima.
- **Parar**: indicador de digitação usa somente quadrado vermelho, sem texto.
