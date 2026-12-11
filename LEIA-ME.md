# Ora et Labora — treinos, hábitos e leitura

Web app para usar **durante** o treino: mostra o treino do dia, você anota repetições e carga de cada série,
e ao salvar começa um timer de descanso com bipe nos últimos 3 segundos. Os dados ficam no celular e,
se você conectar, numa planilha do seu Google Drive.

## Arquivos

| Arquivo | O que faz |
|---|---|
| `index.html` | Esqueleto da página (barra, timer, painel de anotar série) |
| `styles.css` | Aparência. As cores ficam nas variáveis no topo |
| `app.js` | Lógica: telas, treino em andamento, timer, histórico, backup |
| `sheets.js` | Conversa com o Google (login, seletor de planilha, leitura e escrita) |
| `config.js` | Suas chaves do Google e o tempo de descanso padrão |
| `manifest.webmanifest`, `sw.js`, `icon.svg` | Permitem instalar como app e abrir sem internet |
| `serve.ps1` | Servidor local para testar no computador |

## Testar no computador

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

Abra http://localhost:8080. Dica: no Chrome, F12 → ícone de celular para ver em tamanho de telefone.

## Configurar o Google Planilhas (uma vez, ~15 min)

1. Entre em https://console.cloud.google.com e crie um projeto (ex.: "Treino").
2. **Ative as APIs:** menu → *APIs e serviços* → *Biblioteca*. Ative **Google Sheets API**, **Google Picker API**,
   **Google Drive API** e **Books API** (capas dos livros).
3. **Tela de consentimento:** menu → *Google Auth Platform* (ou *Tela de consentimento OAuth*).
   - Tipo de usuário: **Externo**. Preencha o nome do app e seu e-mail.
   - Em *Acesso a dados*, adicione o escopo `.../auth/drive.file`.
   - Em *Público-alvo*, deixe em **Teste** e adicione como **usuários de teste** o seu Gmail e o dos amigos (até 100).
4. **ID do cliente:** *Credenciais* → *Criar credenciais* → *ID do cliente OAuth* → tipo **Aplicativo da Web**.
   Em *Origens JavaScript autorizadas*, adicione `http://localhost:8080` e, depois de publicar, o endereço do site
   (ex.: `https://seu-usuario.github.io`). Copie o **ID do cliente**.
5. **Chave de API:** *Credenciais* → *Criar credenciais* → *Chave de API*. Restrinja a chave à **Google Picker API**
   e à **Books API**, e aos sites `localhost:8080/*` e `seu-usuario.github.io/*`.
6. **Número do projeto:** menu → *IAM e administrador* → *Configurações* → **Número do projeto**.
7. Coloque os três valores em `config.js`.

> As chaves no `config.js` ficam visíveis no navegador, e isso é normal num app web. O que protege sua conta é o
> login do Google e as restrições da chave (passo 5), não esconder esses valores.

No app: ⚙ → **Criar minha planilha** (recomendado) ou **Escolher planilha existente**.
A planilha terá duas abas:
- **Treinos:** `Treino | Exercício | Séries | Repetições | Tipo | Cor | Dias | Minutos`.
  Tipo é `Musculação`, `Presença`, `Contra o tempo` ou `Corrida`; Dias é algo como `ter, qui`.
  Repetições aceita um número (`12`), `máx` (o máximo que der) ou segundos (`30s`).
- **Histórico:** `ID | Data | Treino | Exercício | Série | Repetições | Carga (kg) | Minutos | Observação | Distância (km) | Segundos`.
  Musculação: uma linha por série (séries por tempo usam a coluna Segundos). Presença: uma linha com Exercício = `Treino`.
  Contra o tempo: uma linha `Rodadas` e, se houver, uma `Reps extras`.
  Corrida: uma linha com Exercício = `Corrida`, Minutos e Distância.
- **Hábitos:** `ID | Hábito | Tipo | Meta | Passo | Unidade | Cor | Criado em` (Tipo é `Sim/não` ou `Quantidade`).
- **Hábitos (registro):** `Data | ID | Hábito | Valor`, uma linha por hábito marcado em cada dia.
  As duas abas de hábitos são criadas sozinhas na primeira sincronização.
- **Livros:** `ID | Título | Autor | Status | Acompanhar por | Total | Página atual | Capítulos lidos | Nomes dos capítulos | Nota | Início | Fim | Cor | Capa`
  (Capítulos lidos são números separados por espaço, ex.: `1 2 5`; nomes dos capítulos separados por ` | `).
- **Leituras:** `ID | Data | Livro ID | Livro | Páginas | Capítulos | Minutos`, uma linha por leitura registrada (quanto avançou).
- **Anotações:** `ID | Data | Livro ID | Livro | Página | Texto`.
  A meta de leitura e as abas visíveis ficam só no aparelho (Configurações).

## Atualizar o site

Depois de mudar arquivos: aumente a versão em `sw.js` (`treino-v4` → `treino-v5`), envie os arquivos alterados
pelo GitHub (*Add file → Upload files*, os de mesmo nome são substituídos) e abra o app duas vezes no celular.

A sincronização acontece sozinha ao abrir o app e ao finalizar um treino (ou no botão **Sincronizar**):
envia o que está pendente, depois envia os treinos se você os editou no app, ou baixa os da planilha se não editou.
Sem internet, tudo fica guardado e vai depois.

## Colocar no celular (GitHub Pages, grátis)

1. Crie uma conta em https://github.com e um repositório (ex.: `treino`).
2. *Add file → Upload files*: envie todos os arquivos desta pasta (menos `serve.ps1` e `.claude/`, que não fazem falta).
3. *Settings → Pages → Branch: main → Save*. Em ~1 minuto o site estará em `https://seu-usuario.github.io/treino/`.
4. Adicione esse endereço nas *Origens JavaScript autorizadas* (passo 4 acima; só a parte `https://seu-usuario.github.io`).
5. No celular, abra o endereço:
   - **Android (Chrome):** menu ⋮ → *Instalar app*.
   - **iPhone (Safari):** Compartilhar → *Adicionar à Tela de Início*.

Ao mudar um arquivo, aumente a versão em `sw.js` (`treino-v1` → `treino-v2`) para os celulares pegarem a atualização.

## Limitações conhecidas

- Se o celular **bloquear a tela**, alguns aparelhos (principalmente iPhone) pausam o som. O app pede para manter
  a tela acesa durante o treino; deixe-o aberto na frente.
- O login do Google vale 1 hora. Se expirar, o app pede de novo ao finalizar o treino.
- Trocar de planilha não reenvia séries que já foram para a anterior.
