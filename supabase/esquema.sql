-- Tabelas do controle de acesso do Painel de Carga (Supabase / Postgres).
-- RLS ligado e nenhuma política: só a chave service_role (usada no servidor da Vercel) lê e grava.
create table if not exists public.painel_usuarios (
  email text primary key,
  criado timestamptz not null default now(),
  ultimo timestamptz,
  acessos integer not null default 0,
  origem text not null check (origem in ('admin', 'liberado', 'dominio'))
);
create table if not exists public.painel_regras (
  email text primary key,
  regra text not null check (regra in ('liberado', 'bloqueado')),
  por text not null,
  em timestamptz not null default now()
);
create table if not exists public.painel_codigos (
  email text primary key,
  hash text not null,
  tentativas integer not null default 0,
  expira timestamptz not null
);
create table if not exists public.painel_envios (
  id bigint generated always as identity primary key,
  email text not null,
  ip text not null default '',
  em timestamptz not null default now()
);
create index if not exists painel_envios_email_em on public.painel_envios (email, em);
create index if not exists painel_envios_ip_em on public.painel_envios (ip, em);
create table if not exists public.painel_log (
  id bigint generated always as identity primary key,
  t timestamptz not null default now(),
  email text not null,
  tipo text not null,
  detalhe text not null default '',
  ip text not null default ''
);
create index if not exists painel_log_t on public.painel_log (t desc);

alter table public.painel_usuarios enable row level security;
alter table public.painel_regras enable row level security;
alter table public.painel_codigos enable row level security;
alter table public.painel_envios enable row level security;
alter table public.painel_log enable row level security;
revoke all on public.painel_usuarios, public.painel_regras, public.painel_codigos, public.painel_envios, public.painel_log from anon, authenticated;

-- Histórico da carga em tempo real (minuto a minuto). O ONS só publica o dia de hoje; o painel guarda
-- cada dia aqui para que os dias anteriores também apareçam minuto a minuto. pontos = [[epoch ms, MW], ...]
create table if not exists public.painel_carga_minuto (
  area text not null,
  dia date not null,
  pontos jsonb not null default '[]'::jsonb,
  atualizado timestamptz not null default now(),
  primary key (area, dia)
);
alter table public.painel_carga_minuto enable row level security;
revoke all on public.painel_carga_minuto from anon, authenticated;

-- Programação Diária do ONS resumida para AM, AP e RR (geração programada por usina e MMGD programada
-- por estado, 48 meias horas). Um registro por dia; preenchido pela rotina diária ou na primeira consulta.
create table if not exists public.painel_programacao (
  dia date primary key,
  dados jsonb not null,
  atualizado timestamptz not null default now()
);
alter table public.painel_programacao enable row level security;
revoke all on public.painel_programacao from anon, authenticated;

-- Validação Elétrica (PDO-VAL): % de uso das inequações por meia hora, enviado pela rotina do PC
-- (script Python que lê os PDFs VAL_PDES_*.pdf) ou pela carga manual de CSV no painel.
create table if not exists public.painel_inequacoes (
  dia date not null,
  inequacao text not null,
  hora text not null check (hora ~ '^([01][0-9]|2[0-3]):(00|30)$'),   -- início da meia hora
  valor double precision,
  lim_inf double precision,
  lim_sup double precision,
  perc double precision,                                               -- % de uso (100 = no limite)
  atualizado timestamptz not null default now(),
  primary key (dia, inequacao, hora)
);
alter table public.painel_inequacoes enable row level security;

-- PDO-VAL: o que a leitura automática achou em cada PDF (páginas das inequações em texto), para conferência.
create table if not exists painel_pdoval_debug (
  dia date primary key,
  status text not null,
  linhas int not null default 0,
  paginas jsonb,
  atualizado timestamptz not null default now()
);
alter table painel_pdoval_debug enable row level security;
