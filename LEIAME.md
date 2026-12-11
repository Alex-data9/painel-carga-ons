# Painel de Carga ONS na Vercel

URL: https://painel-carga-ons.vercel.app (projeto Vercel `painel-carga-ons`, conta alex-data9)

## Uso
1. Abra a URL, digite seu e-mail da Eneva e clique em "Enviar código". Chega um código de 6 dígitos por e-mail (vale 10 min, 5 tentativas).
2. Digite o código: o painel abre. Na primeira vez a conta é criada sozinha.
3. Atualiza sozinho a cada 1 min (ou 5 min / desligado). "Sair" apaga a sessão.
Sem login: botão "Ver demonstração" mostra dados SIMULADOS (desligue com `DEMO_HABILITADA=0`).

## Quem entra
- Administradores (`ADMIN_EMAILS`) sempre entram e veem a aba **Acessos**.
- E-mail bloqueado pelo administrador nunca entra; a sessão aberta cai na próxima consulta.
- E-mail liberado pelo administrador entra, mesmo fora do domínio.
- Qualquer e-mail de `DOMINIOS_PERMITIDOS` (padrão `eneva.com.br`) entra, depois de confirmado pelo código.
- Aba **Acessos** (só administrador): liberar, bloquear, desbloquear, lista de pessoas e registro dos 200 últimos eventos (entrou, saiu, código enviado, código errado, acesso negado e ações do administrador, com IP).
- Para trocar o código por e-mail por login Microsoft no futuro, só mudam `api/acesso/*` e a tela de login; as regras (`api/_lib/acesso.js`) e a sessão ficam iguais.

## Segurança
- Ninguém digita senha do ONS no site. O servidor consulta o ONS com a conta de serviço de `ONS_USUARIO` / `ONS_SENHA`, que ficam só nas variáveis de ambiente (nunca no código nem no git). O token do ONS fica só na memória da função.
- O cookie (`ons_sess0`) é httpOnly, Secure, SameSite=Strict, criptografado com AES-256-GCM (`SESSION_SECRET`) e guarda só o e-mail e a hora de entrada. Dura no máximo 8 h. Trocar `SESSION_SECRET` derruba todas as sessões.
- Códigos de acesso ficam no banco só como HMAC (nunca o código em si); limite de 5 pedidos por e-mail e 30 por IP a cada 15 min.
- Banco: Supabase. Tabelas `painel_usuarios`, `painel_regras`, `painel_codigos`, `painel_envios`, `painel_log` com RLS ligado e sem políticas: a chave pública não lê nada; só o servidor, com `SUPABASE_SERVICE_ROLE_KEY`. Esquema em `supabase/esquema.sql`.

## Painel
- Três gráficos lado a lado (Amazonas, Amapá, Roraima), um estado em foco (botão Focar ou seletor) ou a soma AM + AP + RR. Na visão Soma, abaixo do gráfico dos três, há um gráfico personalizado com a soma de duas áreas à escolha (AM + RR, AM + AP ou AP + RR; padrão AM + RR, a escolha fica salva no navegador), com os mesmos cartões e curvas. `GET /api/carga?regiao=AM_RR|AM_AP|AP_RR` devolve essas somas.
- Botão Recolher em cada estado (e "Recolher todas as informações") esconde os cartões e deixa só o gráfico; a escolha fica salva no navegador.
- Curvas do gráfico (rótulos = nome original do campo no ONS, por extenso; a aba **Legendas** explica cada valor de todas as abas):
  - **Carga global** (linha mais alta): `val_cargaglobal`, a carga total, incluindo a parte atendida pela MMGD (solar em telhados etc.).
  - **Carga global sem MMGD** (linha de baixo): `val_cargaglobalsmmgd`, o que a rede atende, já descontada a MMGD.
  - **Carga MMGD**: `val_cargammgd`, a diferença entre as duas.
  - **Carga global programada**: `val_cargaglobalprogramada`. **Geração programada MMGD**: `val_geracaoprogramada` das usinas MMGD da Programação Diária.
- Fontes dos dados:
  1. **Carga verificada** (todos os dias, inclusive hoje): API pública dos Dados Abertos do ONS, sem login, `https://apicarga.ons.org.br/prd/cargaverificada?dat_inicio=…&dat_fim=…&cod_areacarga=AM`, por meia hora, atualizada ao longo do dia, com os três campos acima. Se ela falhar, o painel usa o Integra `GET /cargaglobal/cargav` (`val_cargaglobal`, sem a MMGD separada).
  2. **Hoje, minuto a minuto**: conjuntos públicos `https://tr.ons.org.br/Content/Get/Carga_AM_json`, `Carga_AP_json`, `Carga_RR_json` (`{instante, carga}`), com 5 a 10 min de atraso do próprio ONS. Esse valor é a carga global (bate com `val_cargaglobal`). A carga global sem MMGD de cada minuto é ela menos a MMGD verificada da meia hora que contém o minuto; na meia hora em curso a MMGD ainda não saiu, então só aparece a carga global até ela fechar.
  3. **Carga programada**: Integra `GET /cargaglobal/cargap` (`val_cargaprogramada`); se falhar, Dados Abertos `cargaprogramada` (`val_cargaglobalprogramada`). Também é carga global (mesma base da linha "sem MMGD").
  4. Em todas, `din_referenciautc` é o **fim** da meia hora.
  - **Dias anteriores minuto a minuto**: o ONS só publica o minuto a minuto do dia de hoje. O painel guarda esses minutos no Supabase (tabela `painel_carga_minuto`, uma linha por área e dia) a cada consulta de hoje (no máximo a cada 5 min) e num cron diário (`/api/cron/carga`, `vercel.json`, roda entre 23 h e 0 h de Brasília no plano Hobby). Ao abrir um dia anterior, usa esse histórico; horários sem histórico (ou dias antes de o histórico começar) ficam com a carga verificada por meia hora. Opcional: `CRON_SECRET` na Vercel faz o cron exigir o cabeçalho que a própria Vercel envia.
  5. **Δ carga − programada**: média da carga global (linha "sem MMGD") na meia hora `(t − 30 min, t]` menos a programada de `t`, na última meia hora completa (as duas na mesma base).
  6. **Geração programada MMGD** (curva tracejada roxa, escala da direita, ao lado da Carga MMGD): vem da Programação Diária do ONS (Dados Abertos, sem login, `https://ons-aws-prod-opendata.s3.amazonaws.com/dataset/programacao_diaria/PROGRAMACAO_DIARIA_AAAA_MM_DD.csv`), somando as usinas "MMGD Fotovoltaica Totalizada na Barra N" de cada estado. É a MMGD programada do DESSEM, por meia hora (patamar p termina em p × 30 min, horário de Brasília).
- Falhas do ONS: o tempo real (`tr.ons.org.br`) às vezes demora ou cai. O servidor tenta duas vezes (6 s e 4 s), fica 45 s sem tentar depois de uma falha e, enquanto isso, devolve o último dado bom (até 3 h) com um aviso; as três áreas são buscadas em paralelo, então uma consulta não passa de uns 11 s. Na tela, se uma atualização falhar, os gráficos ficam, aparece um aviso amarelo com a hora dos dados e a próxima tentativa vem em 20 s.
- **Período** (aba Carga): barra de 1 a 30 dias, terminando no dia escolhido (fica salva no navegador). O dia escolhido continua igual à visão de um dia (minuto a minuto); os dias anteriores vêm por meia hora da carga verificada e programada dos Dados Abertos, pedidos em blocos de até 7 dias em paralelo (um bloco que falhe é pedido dia a dia; dia que ainda falhe fica em branco com aviso). A MMGD programada desses dias só aparece nos dias que o painel já guardou no Supabase (não baixa um CSV de 40 MB por dia). `GET /api/carga?…&dias=N`. Geração Norte e Cruzamento continuam só com hoje: o ONS não publica histórico desses dados em tempo real.
- Linhas: acima dos gráficos de carga há um botão para cada curva (e "Ocultar todas" / "Mostrar todas"); clicar no nome da curva na legenda faz o mesmo. A escolha vale para todos os gráficos de carga, inclusive o de duas áreas, e fica salva no navegador.
- Zoom: até 5 minutos na tela, com marcas de 1, 2, 5, 10, 15 ou 30 min conforme a janela. Arrastar sobre o gráfico, Ctrl + roda, pinça no celular, botões + / − / Dia inteiro (sincronizado entre os três, opcional). Shift + arrastar move a janela.
- Tema: botão sol/lua no topo alterna modo claro e escuro (verde-petróleo); sem escolha salva, segue o tema do sistema (`tema.js`).
- Medição de Δ: clique em dois pontos do mesmo gráfico (podem ser de curvas diferentes).
- Aba **Geração Norte**: geração hidráulica, térmica, eólica e solar (áreas empilhadas ou linhas) e a carga do subsistema Norte, minuto a minuto, só o dia de hoje. `GET /api/geracao?sub=Norte` busca no servidor os conjuntos públicos do ONS `Geracao_Norte_<Fonte>_json` e `Carga_Norte_json` (em `https://tr.ons.org.br/Content/Get/…`, sem token; HTTP 204 = fonte sem usina, ex.: nuclear), com cache de 60 s. Para outro subsistema (SIN, Nordeste, SudesteECentroOeste, Sul), acrescente-o em `SUBSISTEMAS` em `api/geracao.js`.
- Aba **Cruzamento** (só hoje): junta `/api/geracao?sub=Norte` e `/api/carga?regiao=AM_AP_RR` no navegador, casando geração, carga do Norte e carga de AM + AP + RR pelo mesmo minuto (todos em tempo real). Mostra a geração do Norte empilhada com a carga do Norte e a carga dos três estados (carga global, linha "sem MMGD", a mesma base da carga do Norte), e um gráfico em % com a participação dos três estados na carga do Norte e a cobertura térmica (térmica do Norte ÷ carga dos três estados; é um indicador, não a origem da energia). Cartões: carga dos três estados, participação, cobertura térmica, saldo do Norte (geração − carga) e o saldo no pico dos três estados.
- `GET /api/carga?regiao=AM_AP_RR&dia=AAAA-MM-DD&separado=1` devolve uma série por área.
- Aba **Programação**: geração programada de cada usina de AM, AP e RR por meia hora (áreas empilhadas por fonte) e a MMGD programada, com filtro AM + AP + RR / AM / AP / RR (salvo no navegador), cartões na meia hora atual (ou na de maior geração, em outros dias) e tabela das usinas (na meia hora, máxima e energia no dia). Permite ver o dia seguinte, que o ONS publica por volta das 18 h da véspera. `GET /api/programacao?dia=AAAA-MM-DD` (404 quando ainda não publicada).
- Aba **Legendas**: uma tabela por aba com o rótulo do painel, o nome original do campo nos dados do ONS, o que significa e a unidade, e as fontes (endpoints) de cada aba. Não consulta nada.
  - O CSV do ONS tem uns 40 MB com o SIN inteiro; o servidor lê em fluxo e guarda só AM, AP e RR no Supabase (tabela `painel_programacao`, uma linha por dia, uns 8 KB). Um cron diário (`/api/cron/programacao`, 20 h de Brasília) guarda o dia seguinte e o de hoje; se ele ainda não tiver rodado, a primeira consulta do dia baixa e guarda.
- Aba **Inequações** (Validação Elétrica da Programação, PDO-VAL): % de uso de cada inequação (XGJP e JPOR) por meia hora, com a linha do limite em 100%, cartões (pico, média e meias horas ≥ 100%) e tabela; aceita o dia seguinte e a barra Período (1 a 30 dias; com mais de um dia a tabela mostra o pico de cada dia). `GET /api/inequacoes?dia=AAAA-MM-DD[&dias=N]`. Dados na tabela `painel_inequacoes` do Supabase (dia, inequação, hora no início da meia hora, valor, limites, %).
  - **Busca automática**: o ONS só publica em PDF (`VAL_PDES_AAAAMMDD.pdf`) no SINtegre, com login. O cron `/api/cron/pdoval` (20h30 de Brasília) entra no SINtegre com a conta de serviço (formulário de login do próprio ONS, sem Microsoft), baixa o PDF de amanhã, hoje e ontem (pula dias já gravados), lê as tabelas das inequações (`api/_lib/pdoval.js`, com `pdfjs-dist`) e grava. Se o ONS recusar a senha, fica 30 min sem tentar para não bloquear a conta. Cada leitura guarda em `painel_pdoval_debug` o texto das páginas que citam as inequações, para ajustar a leitura se o formato do PDF mudar.
  - O administrador tem, na própria aba, o botão **Buscar dia mostrado** e pode ver os passos do acesso em `/api/cron/pdoval?dia=AAAA-MM-DD&diag=1` (só host, caminho e status; nunca usuário, senha ou cookie).
  - Também aceita CSV (cartão "Carregar CSV", só administrador) e envio por outra rotina: `POST /api/inequacoes` com `Authorization: Bearer <INEQ_CHAVE>` e `{ linhas: [{dia, inequacao, hora, valor, lim_inf, lim_sup, perc}] }`, até 5000 linhas por envio, tudo ou nada.

## Regiões
Os dicionários de dados do ONS (Carga Verificada e Carga Programada) listam AM, AP e RR como áreas de carga (`cod_areacarga`).
A opção "soma" junta as três por horário, só quando as três têm o dado.

## Arquivos
- `index.html`, `app.js`, `estilo.css`, `tema.js`: tela de login e painel (fonte Manrope local em `fonts/`; logo e foto de usina da Eneva em `img/`)
- `api/acesso/codigo.js`, `api/acesso/entrar.js`: login por código no e-mail
- `api/admin.js`: aba Acessos (só administrador)
- `api/login.js` (só demonstração), `api/logout.js`, `api/sessao.js`, `api/carga.js`, `api/geracao.js`, `api/programacao.js`
- `api/inequacoes.js`: aba Inequações (leitura e carga de CSV)
- `api/cron/[tarefa].js`: uma função só para as rotinas diárias (`/api/cron/carga`, `/api/cron/programacao`, `/api/cron/pdoval`), que ficam em `api/_lib/cron/`. O plano Hobby aceita no máximo 12 funções por deploy (hoje são 11): para um endpoint novo, prefira juntar a um existente.
- `api/_lib/sintegre.js` (acesso ao SINtegre sem navegador) e `api/_lib/pdoval.js` (leitura do PDF)
- `api/_lib/`: sessão em cookie, regras de acesso, banco (Supabase), envio de e-mail, cliente da API do ONS, lista de regiões
- `supabase/esquema.sql`: tabelas do controle de acesso, do histórico minuto a minuto e da programação
- `vercel.json`: região gru1 (São Paulo), cabeçalhos de segurança e os três crons
- `package.json`: única dependência, `pdfjs-dist` (leitura do PDF no servidor)

## Variáveis de ambiente
Na Vercel: projeto > Settings > Environment Variables (marque **Sensitive** nas secretas). Localmente: arquivo `.env.local` (ignorado pelo git; modelo em `.env.example`).

| Variável | Obrigatória | Secreta | Para quê |
|---|---|---|---|
| `ONS_USUARIO` | sim | não | e-mail da conta de serviço do SINtegre |
| `ONS_SENHA` | sim | **sim** | senha dessa conta |
| `SESSION_SECRET` | sim | **sim** | chave do cookie (32+ caracteres aleatórios) |
| `SUPABASE_URL` | sim | não | Supabase > Project Settings > API > Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | sim | **sim** | Supabase > Project Settings > API Keys > `service_role` / secret key |
| `SMTP_HOST` | sim* | não | `smtp.gmail.com` (envio pelo Gmail; tem prioridade sobre o Resend) |
| `SMTP_PORTA` | não | não | padrão `465` |
| `SMTP_USUARIO` | sim* | não | o endereço Gmail que envia |
| `SMTP_SENHA` | sim* | **sim** | senha de app do Gmail (16 letras), não a senha normal |
| `EMAIL_REMETENTE` | não | não | nome e endereço no "De", ex.: `Painel de Carga <endereco@gmail.com>` |
| `RESEND_API_KEY` | sim* | **sim** | alternativa ao SMTP, quando houver domínio verificado no Resend |

\* Use o SMTP (Gmail) **ou** o Resend.
| `CRON_SECRET` | sim** | **sim** | texto aleatório (32+ caracteres); a Vercel envia sozinha nos crons |
| `SINTEGRE_USUARIO`, `SINTEGRE_SENHA` | não | **sim** (a senha) | conta do SINtegre para o PDO-VAL, se for outra; sem elas, usa `ONS_USUARIO` / `ONS_SENHA` |
| `INEQ_CHAVE` | não | **sim** | chave (24+ caracteres) para outra rotina enviar inequações por `POST /api/inequacoes` |
| `PDOVAL_INEQUACOES` | não | não | inequações lidas do PDF, padrão `XGJP,JPOR` |

\*\* Sem `CRON_SECRET` o cron do PDO-VAL não roda (só o administrador pelo botão), porque ele faz login no SINtegre.
| `ADMIN_EMAILS` | não | não | administradores, separados por vírgula |
| `DOMINIOS_PERMITIDOS` | não | não | padrão `eneva.com.br` |
| `DEMO_HABILITADA` | não | não | `0` desliga a demonstração |
| `ONS_BASE_URL`, `GERACAO_BASE_URL`, `CARGA_ABERTA_URL`, `PROGRAMACAO_BASE_URL`, `SINTEGRE_URL` | não | não | só para testes |
