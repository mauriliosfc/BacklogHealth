# Backlog Health Dashboard — Guia de Código

> Dashboard Node.js local para monitoramento de saúde de backlogs no Azure DevOps.
> Zero dependências externas em runtime — apenas módulos nativos do Node.js.
> Histórico completo de decisões: [`docs/decisions.md`](docs/decisions.md)
> **Nota:** `docs/decisions.md` não é carregado automaticamente. Consulte-o explicitamente quando precisar entender o contexto histórico de uma decisão antes de alterá-la (ex: "por que o filtro de sprint funciona assim?", "por que esse campo não usa `_links`?").

---

## Arquitetura

### Estrutura de arquivos

```
dash_azure_gestao_pessoal/
├── server.js              ← thin router ~190 linhas + helpers json()/page()
├── config.js              ← loadConfig, saveConfig, getCfg, parseOrgInput, getDisplayName, getProjectConfig, getOrg (multi-org)
├── azureClient.js         ← azureGet(url, org?), azurePost(path, body, org?), rawAzureGet; sem org = principal
├── projectService.js      ← fetchProject, fetchProjectDetail, buildCardHTML, fetchUATPlans
├── teamCapacityService.js ← fetchTeamCapacity
├── reportService.js       ← buildReport, fetchAzureReport, fetchSnReport, cacheInvalidate (cache JSON 6h)
├── servicenowClient.js    ← snGet (HTTPS Basic auth, mesma estrutura do azureClient)
├── aiClient.js            ← chatCompletion, testConnection (Foundry / Azure OpenAI / genérico)
├── snMcp/                 ← login SSO do Service Now pelo Edge (CDP, sem Python) — ver docs/sn-sso.md
│   ├── index.js           ← registro por instância + fachada: get() na Table API com a sessão, limite de 8, 202/429, BIG-IP
│   ├── sessionManager.js  ← estados, sessão salva → sem janela → janela, cooldown, keep-alive
│   ├── edgeLogin.js       ← fluxo SSO → Microsoft → instância; captura cookies, g_ck e UA
│   ├── cdpPipe.js         ← CDP por --remote-debugging-pipe, findEdge, killProfileProcesses
│   ├── loginRules.js      ← regras puras portadas do mfa-servicenow-mcp (URLs, cookies, BIG-IP)
│   ├── sessionStore.js    ← arquivo de sessão (token e BIG-IP rotacionados)
│   └── upstream.json      ← versão de referência do original + mapa de casos (docs/sn-sso-upstream.md)
├── scripts/               ← release.js, check-sn-upstream.js, sn-sso-debug.js
├── electron/
│   ├── main.js            ← instância única, splash, BrowserWindow pré-aquecida, nativeTheme, ipcMain, update check
│   ├── preload.js         ← contextBridge — expõe electronAPI ao renderer (themeChanged, localeChanged, updater events)
│   ├── splash.html        ← janela de carregamento autocontida (sem servidor); também vira build/splash.bmp
│   ├── splashPrefs.js     ← resolveLang, resolveTheme, splashText, readPrefs/writePrefs (userData/splash.json)
│   └── updater.js         ← checkForUpdates (Azure Blob latest.json; sem config cai no GitHub), downloadUpdate (confere SHA-256), launchAndQuit (/S --force-run)
├── handlers/              ← funções puras async — sem req/res, reutilizáveis por HTTP ou Electron IPC
│   ├── utils.js           ← HttpError, httpError(), readBody()
│   ├── state.js           ← singleton cachedHTML (getter/setter)
│   ├── dashboard.js       ← renderDashboard, renderSetup, buildAndCache
│   ├── projects.js        ← listProjects, setup, removeProject
│   ├── azure.js           ← getDetail, getTeamCapacity, getUAT, getReportFields, getUSStates, getContext
│   ├── ai.js              ← getAiConfig, saveAiCfg, testAiConnection, chat
│   ├── report.js          ← getReportConfig, saveReportConfig, getReport, getIncidents
│   ├── sn.js              ← getSnCfg, saveSnCfg, testSn, listSnInstances, removeSnInstance (por instanceId)
│   ├── feedback.js        ← submitFeedback
│   ├── branding.js        ← getBranding, getBrandPresets, saveBranding (marca do cliente)
│   └── snMcp.js           ← getMcpStatus, connectMcp, warmupMcp, disconnectMcp (modo SSO)
├── utils/
│   ├── paths.js           ← DATA_DIR, CONFIG_PATH, CACHE_DIR (prioridade: ELECTRON_DATA_DIR → pkg → __dirname)
│   ├── health.js          ← calcHealth (compartilhado com frontend via mesma lógica)
│   ├── workItemProfile.js ← getWorkItemProfile, readEstimate, statesOr (perfil do tipo de item principal)
│   ├── orgs.js            ← orgIdFor, getDisplayName, assignProjectKeys (funções puras de organização)
│   ├── snInstances.js     ← normalizeSnInstances, snIdFor, uniqueSnId, snPublic (funções puras de instâncias SN)
│   ├── updateSecret.js    ← encryptSecret/decryptSecret do SAS de leitura embutido (AES-256-GCM)
│   ├── updateCfg.js       ← template (baseUrl, sas cifrado) preenchido só no build pelo release.js
│   ├── brandPresets.js    ← BRAND_PRESETS (Accenture, CNH, Vale), resolveBranding, contrastText, validateLogoDataUrl
│   ├── paginate.js        ← paginatedItems (lotes de 200)
│   └── iterMap.js         ← fetchIterMap (classificationnodes + fallback team)
├── public/
│   ├── style.css          ← todo o CSS (dark/light, Electron, scrollbar, zero duplicatas); tokens --brand* no topo
│   ├── brand.css          ← logo do cliente, "Powered by Accenture", aba Aparência (carregado também pelo onboarding)
│   ├── brand/             ← logos dos presets (accenture[-dark].svg, cnh[-white].png, vale.png)
│   ├── app.js             ← entry point ES Module: importa módulos, expõe window globals
│   ├── i18n/              ← pt.json, en.json (padrão), es.json
│   └── modules/
│       ├── constants.js   ← US_TYPES, getItemTypes(), getEstimateField()
│       ├── health.js      ← calcHealth (browser)
│       ├── utils.js       ← fmtD, buildSprintData
│       ├── filters.js     ← applyFilter, initFilters, openCardStat
│       ├── detail.js      ← loadDetailData, buildDetailHTML, openDetailStat
│       ├── daily.js       ← openDaily, openDailyForProject, refreshDaily
│       ├── burndown.js    ← openBurndown, openBurndownFromDaily
│       ├── teamCapacity.js← openTeamCapacity, showDashboardView
│       ├── copilot.js     ← openCopilot, sendCopilotMessage, _loadRichContext
│       ├── report-state.js← S — objeto de estado compartilhado (34 linhas)
│       ├── report-charts.js← renderizadores de gráficos puros (1117 linhas, importa S)
│       ├── report-pickers.js← pickers, modal de incidentes, exportHtml (1243 linhas, callback injection)
│       ├── report.js      ← orquestrador: drag, config, renderers, openReport (~1220 linhas)
│       ├── snConfig.js    ← modal de configuração SN acessível pelo Report Modal
│       ├── itemsModal.js  ← openItemsModal({ title, items, showPts, defaultFilters })
│       ├── alias.js       ← getAlias, setAlias, applyAliases
│       ├── deliveryPlan.js← openDeliveryPlan (view, não modal — mesmo padrão do teamCapacity)
│       ├── updater.js     ← initUpdater, updDownload, updInstall, updDismiss (banner de update)
│       ├── theme.js       ← setTheme, toggleTheme (notifica Electron via electronAPI.themeChanged)
│       ├── branding.js    ← initBranding, applyBranding, poweredByHTML, brandingForExport
│       ├── timer.js       ← startTimer, doRefresh
│       └── i18n.js        ← initI18n, t(), setLocale, applyTranslations
├── views/
│   ├── dashboard.html     ← template com tokens {{SUBTITLE}}, {{CARDS}}, {{SUMMARY_BAR}}, etc. + #dp-view + #update-banner
│   ├── setup.html         ← template da tela de configuração
│   └── report.html        ← template do Review Mensal
├── tests/
│   ├── unit/
│   │   ├── config.test.js
│   │   ├── handlers/      ← ai, azure, projects, report, sn, sn-dashboard, snMcp, utils
│   │   ├── snMcp/         ← loginRules, cdpPipe, edgeLogin, sessionManager, sessionStore, index, registry
│   │   ├── scripts/       ← check-sn-upstream, sn-sso-debug
│   │   └── utils/         ← health, paginate, snInstances
│   └── integration/       ← planejado: supertest + nock
├── dist/electron/         ← Backlog Health Setup x.x.x.exe + Backlog Health x.x.x.exe (não versionado)
└── config.json            ← credenciais (gerado automaticamente, não versionado)
```

### Camadas

```
Requisição HTTP → server.js (parse params) → handler puro → helpers json()/page()
                                                  ↓
                               config.js · azureClient · projectService
                               reportService · servicenowClient · aiClient
                                                  ↓
                                   utils/ (health · paginate · iterMap · paths)
```

---

## Padrões e Convenções

### handlers/ — camada de domínio

Funções puras `async` sem `req`/`res`. Erros HTTP lançam `HttpError(status, msg)` de `handlers/utils.js`.
Os mesmos handlers serão chamados pelo Electron via IPC sem alteração.

```js
const { httpError } = require('./utils');
if (!project) httpError(400, 'project required');
```

### server.js — thin router

Dois helpers eliminam try/catch por rota:

```js
async function json(res, fn) { /* await fn(), HttpError → status HTTP */ }
async function page(res, fn) { /* idem para HTML */ }
```

**Atenção:** `/api/report-config` deve ser testado **antes** de `/api/report` (ambiguidade de `startsWith`).

### state.js — cachedHTML compartilhado

`handlers/state.js` — getter/setter para `cachedHTML`. Compartilhado entre `dashboard.js`, `projects.js` e futuro IPC sem prop drilling.

### utils/paths.js — caminhos graváveis

Fonte única de verdade. Prioridade: `ELECTRON_DATA_DIR` env var → `process.pkg` dir → `__dirname`.
**Nunca** computar caminhos inline — sempre importar:
```js
const { CONFIG_PATH, CACHE_DIR } = require('./utils/paths');
```

### Frontend — ES Modules nativos

`public/modules/*.js` usam `import/export` nativos (sem bundler, sem build step).
`public/app.js` importa tudo e expõe ao `window.*` para handlers inline (`onclick="fn()"`).

### Templates HTML

`views/*.html` com tokens `{{TOKEN}}`. Lidos uma vez no startup via `fs.readFileSync`.
`renderTemplate(html, vars)` faz substituição simples — sem engine de template, sem nova dependência.

### Salvar config — preservar campos existentes

`POST /setup` e qualquer função de save **sempre** faz spread do config existente:
```js
saveConfig({ ...getCfg(), org, baseUrl, pat, projects });
```
Garante que `ai`, `github`, `servicenow` não sejam perdidos ao reconfigurar projetos.

### itemsModal — componente genérico

```js
openItemsModal({ title, items, showPts?, defaultFilters? })
// items: [{ id, title, url, state, assignedTo, pts }]
// defaultFilters: estados pré-selecionados (ex: ACTIVE_BUG_STATES)
```

O listener global de `filters.js` exclui `.items-filter-select` do fechamento automático — não remover essa verificação.

### work item types por projeto

`workItemType`: qualquer tipo do Azure. `'User Story'` (padrão) e `'Task'` são **legados**.
- Backend: `getWorkItemProfile(projectCfg)` em `utils/workItemProfile.js` → `{ mainTypes, estimateFields, estimateUnit, typeLabel, states, legacy }`
- Frontend: `getProfile(card)` em `constants.js` lê `data-profile` do card (fallback em `data-workitemtype`); `/detail` devolve `profile` só para tipos não legados (`profileFromDetail(data)`)
- Estados: **sempre** `profile.states?.x ?? <lista literal atual>` (`statesOr` / `profileStates`) — legados têm `states: null` e mantêm as listas de cada módulo
- Tipos não legados: `estimateField`, `estimateUnit` e `states` resolvidos no setup (`resolveTypeProfile` em `handlers/projects.js`) e gravados no projeto
- Métricas calculadas apenas dos `mainItems` — **nunca** incluir Bugs nos indicadores
- Fora do escopo: Team Capacity e horas de Task continuam sempre no tipo `'Task'`

### Múltiplas organizações

`config.organizations = [{ id, org, baseUrl, pat, label? }]`; a primeira é a principal e é **espelhada** em `org`/`baseUrl`/`pat` no topo (`saveConfig` faz isso). Configs antigas são migradas em memória no `loadConfig`.
- Cada projeto tem `orgId`; serviços resolvem com `getOrg(pcfg.orgId)` e passam `org` para `azureGet`/`azurePost`/`paginatedItems`/`fetchIterMap`
- Identificador do projeto = `getDisplayName(p)` = `p.key || "nome - time"`. `key` só é gravado quando o nome colide com projeto de outra organização — **não** renomear projetos existentes (cache, localStorage, `snGroupConfigs` usam esse nome)
- `POST /setup` com `orgId` substitui só os projetos daquela organização; PAT em branco = manter o salvo. O PAT **nunca** vai para o HTML (`renderSetup` manda `ORGS_JSON` sem token)
- Rotas: `GET /api/orgs`, `POST /api/orgs/remove`

### Vários Service Now

`config.snInstances = [{ id, instance, label?, mode, user/pass | mcp, assignmentGroups? }]`; a primeira é a principal e é **espelhada** em `servicenow` (armazenamento canônico dela; `normalizeSnInstances` em `loadConfig`/`saveConfig`/`saveSnConfig`).
- Projeto aponta para a instância em `servicenow.instanceId`; sem o campo = principal. Serviços resolvem com `getProjectSnContext(displayName)` (`_snContext` no `reportService`)
- Review Mensal usa a instância do projeto. Dashboard do Service Now mostra os grupos de **todas** as instâncias (`dashboardInstances` em `handlers/sn-dashboard.js`); o card é identificado pelo nome do grupo e `getProjectSnContext` acha a instância pelo grupo
- Aba Service Now: grupos e projetos (com o grupo de cada um) por instância; a aba Azure não tem seletor de grupo
- Cache do SN: `@<id>` no nome só para instância não principal — não mudar o nome da principal
- SSO: um gerenciador por instância (`createSnMcpRegistry` em `snMcp/index.js`); passar sempre o `snCfg` da instância. Ver `docs/sn-sso.md`
- Rotas aceitam `instanceId`: `/api/sn-config`, `/api/sn-test`, `/api/sn-groups`, `/api/prb-fields`, `/api/sn-mcp/*` (`status?all=1`); `GET /api/sn-instances` (sem senha), `POST /api/sn-instances/remove`
- `saveSnCfg` com `instanceId: 'new'` acrescenta; sem `instanceId` edita a principal

### Marca (identidade visual)

Padrão Accenture; marca do cliente **global** em `config.branding`, escolhida na aba Aparência de Configurações.
- Catálogo em `utils/brandPresets.js`. **Novo cliente** = entrada em `BRAND_PRESETS` (`primary`, `secondary`, `logo`, `logoDark?`) + arquivo em `public/brand/`
- CSS: só `--brand`, `--brand-2`, `--brand-on` vêm da marca; o resto deriva com `color-mix`. `--c-blue*` aponta para os tokens da marca. Fundo com a cor da marca = `var(--brand)` + `color: var(--brand-on)` (nunca `--c-blue`, que no escuro é a versão clara para texto). **Não** fixar cor de acento
- Aplicada no cliente (`public/modules/branding.js`) — o HTML do dashboard é cacheado. Toda view tem o script inline no `<head>` que lê `localStorage.branding` (sem piscar)
- Logo: `<div class="brand-logo-box"><img data-brand-logo></div>`. Assinatura: `<div class="powered-by" data-powered-by></div>` — **sempre presente**, roxo Accenture fixo (`--acn-purple`)
- Rotas: `GET /api/branding`, `GET /api/branding/presets`, `POST /api/branding`
- Cores de saúde (verde/amarelo/vermelho) **não** seguem a marca
- Ícone do app nas telas = SVG inline `<svg class="app-icon">` (segue a marca); não voltar a usar `<img src="/icons/icon.svg">`. O `.ico` do Windows é fixo no roxo

### Saúde do Service Now (critérios configuráveis)

- Regra pura em `utils/snHealth.js` (`DEFAULT_SN_HEALTH`, `resolveSnHealth`, `calcSnHealth`): P1, P2, envelhecidos (N dias), sem responsável, sem atualização (N dias), SLA vencido e volume aberto — cada um com Atenção/Crítico (`valor >= limite`), pode ser desligado; **o pior critério vence**
- Config em `cfg.snHealth = { defaults, groups: { <nome do grupo>: {...} } }` — por grupo, por cima do padrão; rotas `GET/POST /api/sn-health-config` (`handlers/snHealthConfig.js`)
- Tela: `public/modules/snHealthConfig.js`; engrenagem da barra abre os critérios da visão ativa (`openActiveHealthConfig`), menu "..." do card abre só o grupo
- SLA vencido: uma consulta `task_sla` por instância, **cruzada com os abertos do grupo** (Resolvido segue `active=true` no Service Now); só roda se algum grupo usa o critério
- Card: `data-health` (lido pelo filtro de saúde) + pílula com `data-health-reasons` (tooltip montado no front com `t()`)

### Botões — padrão

Toda nova classe de botão segue um destes papéis (valores exatos em `public/style.css`; ex.: `.btn-theme`, `.su-btn-ghost`, `.su-save-btn`):

| Papel | Uso | Caixa | Cores |
|---|---|---|---|
| **Ícone** | ações de barra e cabeçalho de modal (tema, atualizar, maximizar, fechar, config) | 34×34, `padding: 0` | `--bg-card`, borda `--bg-border`, ícone `--text-muted`; hover `--bg-el` / `--text-1` / borda `--bg-el2` |
| **Secundário** | ação com texto que não é a principal (IA, Exportar, Testar conexão, Voltar, Cancelar) | altura 34, `padding: 0 14px`, 12px 600 | igual ao Ícone |
| **Primário** | a ação principal da tela/modal (Salvar, Aplicar, Enviar) — no máximo um por área | altura 34, `padding: 0 18px`, 13px 600 | `background: var(--brand)`, `color: var(--brand-on)`; hover `filter: brightness(1.08)` |
| **Perigo** | confirmação destrutiva (Remover, Desconectar) | como o Primário | `--c-red` com texto branco |
| **Grupo segmentado** | escolha exclusiva (AZ/SN, idioma) | caixa única 34px, opções coladas com divisória de 1px | ativa: `--brand-soft` + `--brand-text` + traço inferior de 2px `--brand` |
| **Seletor** (`<select>`) na barra | mês, projeto | altura 34, `padding: 0 10px` | igual ao Ícone, texto `--text-1` |

- **Cantos:** `border-radius: 2px` em todo botão; nada de 6–10px nem pílula (exceto avatar/indicador redondo e o `.su-toggle`)
- **Ícones:** SVG de traço (`stroke="currentColor"`, 16px); **nunca** emoji ou caractere (☀️, ↻, ⏳) como ícone de botão
- **Carregando:** desabilitar o botão — o CSS gira o ícone (`.modal-refresh:disabled svg`); não trocar o conteúdo por outro caractere
- Botões pequenos dentro de linhas/cards (ex.: `.btn-rename`, `.report-field-remove-btn`) mantêm o tamanho compacto, mas com canto de 2px e as mesmas cores
- Copilot mantém o gradiente próprio (`.btn-copilot`, `.copilot-send-btn`) como identidade da IA

### renderTemplate — cuidado com `{{...}}` em JS

`renderTemplate` troca **qualquer** `{{palavra}}` do template (tokens desconhecidos viram vazio), inclusive dentro de `<script>`. Em JS dos templates, não escrever chaves duplas literais (ex.: interpolação de reserva do `_tr` usa `new RegExp('\\{\\{' + k ...)`).

### URLs de work items

Construir como `${baseUrl}/_workitems/edit/${id}`, com o `baseUrl` **da organização do projeto**.
**Nunca** usar `_links.html` da API — quando `&fields=` é usado, `_links` é omitido da resposta.

### Service Now — normalização de campos

Com `sysparm_display_value=all`, campos relacionais retornam `{value, display_value}`:
- `_snVal(v)` → extrai `display_value || value` (para labels visuais e agrupamento)
- `_snRaw(v)` → extrai `value` (para filtros de query e IDs)

Usar `_snRaw` em `number` e `sys_id` para evitar `[object Object]` nos links.

### config.json — estrutura

```json
{
  "org": "myorg", "pat": "...", "baseUrl": "https://dev.azure.com/myorg",   // espelho da principal
  "organizations": [{ "id": "myorg", "org": "myorg", "baseUrl": "https://dev.azure.com/myorg", "pat": "..." },
                    { "id": "outra", "org": "outra", "baseUrl": "https://outra.visualstudio.com", "pat": "...", "label": "Cliente B" }],
  "projects": [{ "name": "Alpha", "orgId": "myorg", "workItemType": "User Story", "team": "opcional",
                 "servicenow": { "assignmentGroup": "sys_id", "assignmentGroupName": "..." } },
               { "name": "Alpha", "orgId": "outra", "key": "Cliente B / Alpha", "workItemType": "Issue",
                 "estimateField": "Microsoft.VSTS.Scheduling.Effort", "estimateUnit": "points",
                 "states": { "new": ["To Do"], "active": ["Doing"], "done": ["Done"], "removed": [] } }],
  "ai": { "endpoint": "...", "apiKey": "...", "model": "...", "apiVersion": "..." },
  "servicenow": { "instance": "empresa.service-now.com", "user": "...", "pass": "..." },   // espelho da principal
  "snInstances": [{ "id": "empresa", "instance": "empresa.service-now.com", "mode": "api", "user": "...", "pass": "..." },
                  { "id": "clienteb", "instance": "clienteb.service-now.com", "label": "Cliente B", "mode": "mcp", "mcp": { "username": "..." } }]
}
```

---

## Testes

### Regra obrigatória

Todo código novo sem necessidade de integração deve ter testes unitários.
Ao implementar: **criar testes, rodar `npm test`, avisar o usuário**.

### Scripts

```bash
npm test                # roda tudo uma vez
npm run test:watch      # modo watch (re-executa ao salvar)
npm run test:coverage   # exibe cobertura por arquivo
```

### Onde colocar

| Tipo | Pasta |
|---|---|
| Handlers (`handlers/`) | `tests/unit/handlers/` |
| Utilitários (`utils/`) | `tests/unit/utils/` |
| Funções puras de `config.js` | `tests/unit/config.test.js` |
| Integração HTTP (futuro) | `tests/integration/` |

### Convenções

- `jest.mock()` no topo do arquivo, `beforeEach` para setup de estado
- Mensagens de teste em português
- Framework: Jest (`jest.config.js` na raiz, `clearMocks: true`)

### Estado atual: 946 testes, 52 suites, todos passando

| Arquivo | Cobertura |
|---|---|
| `utils/health.js`, `utils/paginate.js`, `handlers/utils.js` | 100% |
| `handlers/ai.js`, `handlers/sn.js` | 100% linhas |
| `handlers/azure.js`, `handlers/projects.js` | ~97–99% |
| `config.js` (funções puras) | 50% |
| `handlers/` total | ~89% |

---

## Decisões arquiteturais chave

> Histórico completo: [`docs/decisions.md`](docs/decisions.md)

| # | Decisão | Por quê importa hoje |
|---|---|---|
| 13 | Métricas baseadas **apenas em User Stories** (não Tasks/Bugs) | Toda nova métrica deve seguir essa regra |
| 17 | Separação em módulos com responsabilidade única | Define onde cada novo código vai |
| 18 | CSS/JS em `public/` como arquivos estáticos | Padrão para qualquer novo módulo frontend |
| 19 | `views/` com tokens `{{TOKEN}}` + `renderTemplate` | Padrão para qualquer novo template HTML |
| 31 | ES Modules nativos no browser | Zero bundler — importar via `import`, expor via `window.*` no `app.js` |
| 32 | `app.js` expõe `window.X` | Necessário para `onclick` inline nos templates — sempre adicionar exports aqui |
| 33 | `utils/` backend compartilhado | Lógica reutilizável vai em `utils/`, não duplicada nos services |
| 37 | `server.js` serve `public/` dinamicamente | Novos arquivos em `public/` ficam disponíveis automaticamente |
| 94 | `POST /setup` preserva campos via spread | Crítico: reconfigurar projetos não pode apagar credenciais de IA/SN |
| 98 | `itemsModal` como componente genérico | Reutilizar para qualquer lista de work items — não criar modais paralelos |
| 102 | `.items-filter-select` excluído do listener global | Fix que não deve ser revertido — fecha o dropdown imediatamente sem isso |
| 109 | URL via `baseUrl/_workitems/edit/${id}` | `_links` é omitido quando `&fields=` é usado na API |
| 131 | Cache key com sufixo `groupFields` | Configs diferentes coexistem — não simplificar a chave |
| 157 | `utils/paths.js` fonte única de caminhos | Electron injetará `ELECTRON_DATA_DIR` — mudar em um só lugar |
| 158 | `handlers/` como domínio puro | Preparação Electron: handlers chamáveis por IPC sem alteração |
| 159 | `state.js` singleton para `cachedHTML` | Compartilhado entre handlers — não converter em variável local |
| 160 | `json(res, fn)` e `page(res, fn)` | Padrão para toda nova rota em `server.js` |
| 161 | `server.js` ~190 linhas de roteamento puro | Manter thin — lógica de negócio fica nos `handlers/` |
| 162 | `electron/preload.js` com `contextBridge` | `contextIsolation: true` — nunca usar `nodeIntegration: true`; toda comunicação renderer→main via `ipcRenderer` exposto pelo preload |
| 163 | `titleBarStyle: 'hidden'` + `titleBarOverlay` + `body.electron-app::before` | `titleBarOverlay` estiliza apenas os 3 botões nativos; o pseudo-elemento CSS cobre o restante da largura com `background: var(--bg-card)` e `-webkit-app-region: drag` |
| 164 | `nativeTheme.on('updated')` + `ipcMain.on('theme-changed')` | OS-level usa `nativeTheme`; toggle interno envia `theme-changed` via IPC — ambos chamam `win.setTitleBarOverlay(colors)` |
| 165 | Modais com `top: 36px; left: var(--sidebar-w)` no Electron | Botões nativos do Windows são renderizados acima de qualquer CSS z-index — modal começa abaixo da barra; sidebar-collapsed usa `left: var(--sidebar-w-col)` |
| 166 | Padrão de view: cada `open*` esconde todos os siblings | `openDeliveryPlan` esconde `#tc-view`; `openTeamCapacity` esconde `#dp-view`; `showDashboardView` esconde ambos — manter consistente ao adicionar novas views |
| 225 | Atualização pelo Azure Blob (`backloghealthsystem/builds`, `latest.json` + `v<versão>/`), SAS só leitura cifrado em `utils/updateCfg.js` no build | Nunca commitar `updateCfg.js`/`feedbackCfg.js` preenchidos nem embutir chave da conta; publicar com `node scripts/release.js <versão> [--github]` |
| 167 | `electron/updater.js` com native `https` | Sem `electron-updater` (exige code signing); GitHub API retorna nomes de asset com pontos (`Backlog.Health.Setup.x.x.x.exe`) — filtro `/setup/i.test(a.name)` continua funcionando |
| 168 | Queries SN: datas com `new Date(y, m-1, d, h, min, sec).toISOString()` | `"YYYY-MM-DDT00:00:00Z"` é UTC — no BRT (UTC-3) corresponde às 21h do dia anterior; divergência causava contagens diferentes das exibidas no SN e nas extrações Excel |
| 169 | Encerramento de incidente = apenas `resolved_at`; `closed_at` ignorado em todos os cálculos | Double-count ao usar `OR closed_at`; `closed_at` sem `resolved_at` não representa trabalho concluído — regra aplicada nos 5 locais onde isso é calculado (`incClosedQuery`, `incClosedQ` do histórico, `incAvgResolutionDays`, `fetchSnIncidentBacklog` mode='closed', `calcMttrByPriority`) |
| 170 | Meses por gráfico em `chart.months` (não global) em `incidentCharts`/`prbCharts` | Global compartilhado altera todos os gráficos ao mudar um; `chart.months` no objeto com fallback para `S.incidentMonths`/`S.prbMonths`; servidor recebe `Math.max(...todos)` — toda nova chart que suportar configuração de meses deve seguir esse padrão |
| 177 | Modo SSO do SN: navegador só faz login; dados pela Table API com a sessão, limite de 8 simultâneas + retry 202/429 | Sessão SSO aceita ~12 transações; acima disso 202 sem corpo virava "zero" — não aumentar o paralelismo |
| 179 | Login SSO em Node controlando o Edge por CDP (`--remote-debugging-pipe`), sem Python/Playwright | EXE ~80 MB, sem instalação; casos especiais portados do `mfa-servicenow-mcp` com `// Origem:` — antes de mudar `snMcp/`, ler `docs/sn-sso.md` e `docs/sn-sso-upstream.md` |
| 181 | Nome/formato de perfil e sessão iguais aos do MCP (`session-edge/profile_<host>_<user>`) | Migração da 1.3.x sem novo login — não renomear |
| 226 | Edge do SSO aberto sem `__COMPAT_LAYER` (`edgeEnv`) | Com o modo de compatibilidade do Windows herdado o Edge sai na hora ("profile in use" com 0 processos) — não remover |
| 182 | `npm run check:sn-upstream` + `snMcp/upstream.json` | Ao portar correção do original, atualizar `referenceVersion` e o histórico em `docs/sn-sso-upstream.md` |
| 185 | Perfil do tipo em `utils/workItemProfile.js`; `User Story`/`Task` legados com `states: null` | Nunca trocar as listas literais dos legados — usar `profile.states?.x ?? <lista atual>`; testes de equivalência em `tests/unit/projectService.test.js` |
| 186 | Estimativa e estados de tipos novos resolvidos no setup e gravados no projeto | Falha na API não bloqueia o save; `estimateField: null` = sem estimativa ("—", não penaliza a saúde) |
| 187 | `POST /api/work-item-types` alimenta o seletor de tipo (recomendado = categoria de requisitos) | POST para não expor o PAT na URL |
| 188 | `POST /setup` aceita `projectsJson` e preserva `...prevProj`; descarta campos de estados só se o tipo mudar | Não voltar a montar o projeto só com `servicenow` — apagava indicadores e burndown |
| 190 | `organizations[]` com a principal espelhada no topo | `getAppMode`, gates do `server.js` e downgrade seguem lendo `org`/`pat` do topo — manter o espelho |
| 191 | Projeto identificado por `p.key || nome[ - time]`; `key` só na colisão entre organizações | Nunca migrar identificadores existentes — quebraria cache, aliases e filtros salvos |
| 192 | PAT nunca vai para o HTML; campo em branco mantém o salvo | Não voltar a preencher `{{PAT_VALUE}}` |
| 197 | Aba Azure de Configurações em lista e detalhe (sem aba Projetos); um save grava conexão e projetos da organização | Não separar de novo conexão e projetos em abas/saves diferentes |
| 198 | `requestSingleInstanceLock()` antes de `require('../server')` | A 2ª instância nunca sobe o servidor — cliques repetidos só trazem a janela para frente |
| 199 | Splash com `show: true` imediato (sem `ready-to-show`) | Processo de renderização leva 4–9 s em máquina corporativa; esperar deixava a tela vazia |
| 200 | Janela principal pré-aquecida em `about:blank`; mostrar só quando a URL for a do servidor (`loadServerPage`) | Não voltar a confiar na promise do `loadURL` — resolve cedo e mostrava a janela em branco |
| 201 | `main.js` usa `PORT` do `config.js` | 3031 em dev, 3030 empacotado — nunca fixar a porta no Electron |
| 203 | Installer do update com `/S --force-run` | Sem `--force-run` o app não reabre após a atualização silenciosa |
| 204 | `snInstances[]` com a principal espelhada em `servicenow` | `getAppMode`, dashboard SN e downgrade seguem lendo `servicenow` — manter o espelho |
| 205 | Instância do SN por projeto (`servicenow.instanceId`) no Review Mensal | Cache da principal sem sufixo |
| 206 | SSO com gerenciador por instância (`createSnMcpRegistry`) | Nunca voltar ao singleton: uma instância derrubava a sessão da outra |
| 208 | Dashboard do SN com os grupos de todas as instâncias; card identificado pelo nome do grupo | Não trocar o identificador: apelidos, cache e `snGroupConfigs` usam o nome |
| 210 | Grupos em SSO sem sessão: `needsLogin`, sem consultar | Consultar abria a janela de login só por abrir Configurações |
| 213 | Tokens `--brand*` + `color-mix`; `--c-blue*` aponta para a marca | Cliente novo só precisa da cor primária — nunca fixar cor de acento |
| 215 | Marca aplicada no cliente + `localStorage.branding` no `<head>` | `state.html` é cacheado; não levar a marca para tokens do template |
| 216 | "Powered by Accenture" fixo em todas as telas | Não pode sumir nem seguir a cor do cliente |
| 219 | Layout IT-11: cantos retos, barra da marca no item ativo; cabeçalho do dashboard com o logo do cliente (`.page-brand`) e a sidebar só com o Backlog Health | Novos componentes seguem o mesmo padrão (sem cantos arredondados grandes); não repetir o logo do cliente na sidebar |
| 221 | Padrão de botões (Ícone, Secundário, Primário, Perigo, Grupo, Seletor) — seção "Botões — padrão" | Toda classe nova de botão usa um desses papéis; ícone em SVG, nunca emoji |
| 223 | Visões Azure e Service Now com os mesmos indicadores, filtro de saúde, grade/lista e reordenação | Recurso novo de card numa visão precisa existir na outra; saúde do card SN em `data-health` (o filtro lê esse atributo) |
| 224 | Saúde do SN configurável por grupo (`utils/snHealth.js`, `cfg.snHealth`) | SLA vencido sempre cruzado com os abertos do grupo; não voltar à regra fixa P1/P2 |

---

## Backlog pendente

**Testes**
- [ ] Testes de integração — `server.js` com supertest + nock
- [ ] `utils/iterMap.js` — testes unitários com azureClient mockado

**Electron**
- [x] Electron wrapper com IPC e `ELECTRON_DATA_DIR`
- [x] Título bar tematico + scrollbar customizada
- [x] Modais restritos à área de conteúdo
- [x] Delivery Plan como view (não modal)
- [x] Sistema de atualização no app (GitHub Releases)
- [ ] IPC completo — substituir chamadas HTTP por `ipcMain.handle` para rodar sem servidor local

**Features**
- [ ] Histórico de saúde do backlog (comparar com semanas anteriores)
- [ ] Filtro por responsável além do filtro por sprint
- [ ] Burndown baseado em datas reais de conclusão (histórico de estado)
- [ ] Streaming de respostas da IA (SSE)
- [ ] Troca de idioma sem reload (templates reativos ao locale)
- [ ] Meta contratual de incidentes configurável por projeto
- [ ] Adicionar anexo de imagem ao feedback (GitHub `Contents API`)
- [ ] Migrar para Azure Function + Static Web App para acesso remoto

---

*Stack: Node.js v18+ · Zero dependências runtime · Jest · Electron 33 · electron-builder 25*
