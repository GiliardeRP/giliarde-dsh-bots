# Instalação

Criado por **Giliarde**.

## Requisitos

- DSH `>= 0.2.1-rc.2`
- Node.js 22.19+ ou 24+
- Linux com X11 apenas se for usar computador: `Xtigervnc`, XFCE, `xdotool`, `xset`, ImageMagick (`import`/`convert`) e Chrome/Chromium.

## Instalar via npm

```sh
dsh plugin --profile web add giliarde-dsh-bots
```

Reinicie o DSH, abra **Plugins** e ative `include:bots` se necessário.

## Instalar via tarball

```sh
dsh plugin --profile web add /caminho/giliarde-dsh-bots-1.8.10.tgz
```

Ou use o Plugin Manager → instalar bundle → selecionar o `.tgz`.

## Configuração

O padrão grava em `~/.dsh/bots`. Para mudar, no patch do perfil:

```yaml
- id: bots
  config:
    dataRoot: /caminho/dados
    display: ":99"          # opcional
    browserCommand: "google-chrome --no-sandbox"
```

## Remover

```sh
dsh plugin --profile web remove giliarde-dsh-bots
```

Dados em `~/.dsh/bots` não são removidos automaticamente.

## Segurança

Bots executam shell e podem controlar o X11. Instale apenas em máquina confiável.
