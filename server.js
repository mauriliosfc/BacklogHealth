const dns      = require('dns');
const http     = require('http');
const fs       = require('fs');
const nodePath = require('path');
dns.setDefaultResultOrder('ipv4first');

const { PORT, loadConfig, getCfg, getDisplayName, getAppMode, getSnInstances } = require('./config');
const { HttpError, readBody } = require('./handlers/utils');
const state     = require('./handlers/state');
const dashH     = require('./handlers/dashboard');
const projH     = require('./handlers/projects');
const azureH    = require('./handlers/azure');
const aiH       = require('./handlers/ai');
const reportH   = require('./handlers/report');
const snH       = require('./handlers/sn');
const snMcpH    = require('./handlers/snMcp');
const feedbackH    = require('./handlers/feedback');
const healthCfgH   = require('./handlers/healthConfig');
const indicatorCfgH = require('./handlers/indicatorConfig');
const brandingH     = require('./handlers/branding');
const snHealthCfgH  = require('./handlers/snHealthConfig');

const PUBLIC_DIR = nodePath.join(__dirname, 'public');

// ── Response helpers ──────────────────────────────────────────────────────────

async function json(res, fn) {
  try {
    const data = await fn();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error('[server] 500 error:', e);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
}

async function page(res, fn) {
  try {
    const html = await fn();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(e.message);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const configured = loadConfig();

  if (configured) {
    console.log('🔄 Buscando dados do Azure DevOps...');
    await dashH.buildAndCache();
    console.log('✅ Dados carregados! Iniciando servidor...');
  } else {
    const partialCfg = getCfg();
    if (partialCfg.org && partialCfg.pat) {
      // Credenciais existem mas sem projetos → gera dashboard com empty state
      await dashH.buildAndCache();
      console.log('⚙️  Sem projetos configurados. Iniciando dashboard em modo vazio...');
    } else if (getAppMode() === 'sn-only') {
      console.log('🟣 Modo ServiceNow-only. Carregando incidentes...');
      // No modo MCP o build não bloqueia: sem sessão, os cards mostram "conectando" e o login
      // acontece na janela do MCP; ao conectar, o cache é reconstruído (listener abaixo).
      await dashH.buildAndCache().catch(e => console.error('[startup] SN build failed:', e.message));
      console.log('✅ Dados SN carregados! Iniciando servidor...');
    } else {
      console.log('⚙️  Configuração não encontrada. Iniciando tela de setup...');
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = req.url;

    // ── Static files ──────────────────────────────────────────────────────
    const urlPath    = url.split('?')[0];
    const staticPath = nodePath.join(PUBLIC_DIR, urlPath);
    const staticSafe = staticPath.startsWith(PUBLIC_DIR + nodePath.sep) || staticPath === PUBLIC_DIR;
    if (staticSafe && fs.existsSync(staticPath) && fs.statSync(staticPath).isFile()) {
      const ext       = nodePath.extname(staticPath);
      const mimeTypes = { '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
      const binTypes  = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };
      const noCache   = ext === '.js' || ext === '.css';
      const headers   = { 'Content-Type': binTypes[ext] || ((mimeTypes[ext] || 'text/plain') + '; charset=utf-8') };
      if (noCache) headers['Cache-Control'] = 'no-store';
      res.writeHead(200, headers);
      res.end(fs.readFileSync(staticPath));
      return;
    }

    // ── Marca (identidade visual) — funciona antes do setup ───────────────
    if (req.method === 'GET' && url === '/api/branding') {
      return json(res, () => brandingH.getBranding());
    }
    if (req.method === 'GET' && url === '/api/branding/presets') {
      return json(res, () => brandingH.getBrandPresets());
    }
    if (req.method === 'POST' && url === '/api/branding') {
      const body = await readBody(req);
      return json(res, () => brandingH.saveBranding(JSON.parse(body || '{}')));
    }

    // ── GET /api/projects ─────────────────────────────────────────────────
    if (url.startsWith('/api/projects')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => projH.listProjects({ org: qp.get('org')?.trim(), pat: qp.get('pat')?.trim(), orgId: qp.get('orgId') || undefined }));
    }

    // ── GET /api/orgs ──────────────────────────────────────────────────────
    // Organizações conectadas (sem o PAT)
    if (req.method === 'GET' && url === '/api/orgs') {
      return json(res, () => projH.listOrganizations());
    }

    // ── POST /api/orgs/remove ──────────────────────────────────────────────
    if (req.method === 'POST' && url === '/api/orgs/remove') {
      const body = await readBody(req);
      const { orgId } = JSON.parse(body || '{}');
      return json(res, () => projH.removeOrganization({ orgId }));
    }

    // ── POST /api/work-item-types ─────────────────────────────────────────
    // POST para não expor o PAT na URL
    if (req.method === 'POST' && url === '/api/work-item-types') {
      const body = await readBody(req);
      const { org, pat, project, orgId } = JSON.parse(body || '{}');
      return json(res, () => projH.listWorkItemTypes({ org: org?.trim(), pat: pat?.trim(), project, orgId: orgId || undefined }));
    }

    // ── POST /api/disconnect ──────────────────────────────────────────────
    if (req.method === 'POST' && url === '/api/disconnect') {
      return json(res, () => projH.disconnect());
    }

    // ── POST /api/complete-onboarding ─────────────────────────────────────
    if (req.method === 'POST' && url === '/api/complete-onboarding') {
      return json(res, () => projH.markOnboarded());
    }

    // ── POST /api/remove-project ───────────────────────────────────────────
    if (req.method === 'POST' && url === '/api/remove-project') {
      const body = await readBody(req);
      const { project } = JSON.parse(body || '{}');
      return json(res, () => projH.removeProject({ project }));
    }

    // ── POST /setup ────────────────────────────────────────────────────────
    if (req.method === 'POST' && url === '/setup') {
      const body   = await readBody(req);
      const params = new URLSearchParams(body);
      return json(res, () => projH.setup({
        rawOrg:      params.get('org')?.trim(),
        pat:         params.get('pat')?.trim(),
        projectsRaw: params.get('projects') || '',
        projectsJson: params.get('projectsJson') || '',
        orgId:       params.get('orgId') || undefined,
        label:       params.has('label') ? params.get('label') : undefined,
        addOrg:      params.get('addOrg') === '1',
      }));
    }

    // ── GET /onboarding ────────────────────────────────────────────────────
    if (url === '/onboarding') {
      const onboardingPath = nodePath.join(__dirname, 'views', 'onboarding.html');
      return page(res, () => fs.readFileSync(onboardingPath, 'utf8'));
    }

    // ── GET /settings ──────────────────────────────────────────────────────
    if (urlPath === '/settings') {
      const cfg = getCfg();
      return page(res, () => dashH.renderSetup({ org: cfg.org || '', baseUrl: cfg.baseUrl || '', pat: cfg.pat || '', organizations: cfg.organizations || [], projects: cfg.projects || [] }));
    }

    // ── No config → onboarding (first time) | SN-only | settings (returning) ─
    // API calls from the onboarding flow must still work even without a config,
    // so only redirect page-level requests (not /api/* or /ai/* routes).
    const cfg = getCfg();
    if ((!cfg.org || !cfg.pat) && !url.startsWith('/api/') && !url.startsWith('/ai/')) {
      if (!cfg._onboarded) {
        res.writeHead(302, { Location: '/onboarding' });
        return res.end();
      }
      // SN-only mode: serve the SN dashboard (rebuild if state is empty)
      if (getAppMode() === 'sn-only') {
        if (!state.html) {
          try { await dashH.buildAndCache(); } catch (_) {}
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(state.html || '<p>Loading ServiceNow dashboard...</p>');
      }
      return page(res, () => dashH.renderSetup());
    }
    // org + pat configurados mas sem projetos → dashboard com empty state

    // ── GET /refresh ───────────────────────────────────────────────────────
    if (url === '/refresh') {
      return page(res, async () => { await dashH.buildAndCache(); return state.html; });
    }

    // ── GET /api/team-capacity ─────────────────────────────────────────────
    if (url.startsWith('/api/team-capacity')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => azureH.getTeamCapacity({ project: qp.get('project') }));
    }

    // ── GET /api/uat ───────────────────────────────────────────────────────
    if (url.startsWith('/api/uat')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => azureH.getUAT({ project: qp.get('project') }));
    }

    // ── GET /detail ────────────────────────────────────────────────────────
    if (url.startsWith('/detail?')) {
      const project = new URLSearchParams(url.slice(8)).get('project');
      const displayNames = (cfg.projects || []).map(p => getDisplayName(p));
      if (!project || !displayNames.includes(project)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Projeto não encontrado' }));
        return;
      }
      return json(res, () => azureH.getDetail({ project }));
    }

    // ── POST /ai/context ───────────────────────────────────────────────────
    if (req.method === 'POST' && url === '/ai/context') {
      const body = await readBody(req);
      const { filters = {} } = JSON.parse(body || '{}');
      return json(res, () => azureH.getContext({ filters }));
    }

    // ── GET /ai/config ─────────────────────────────────────────────────────
    if (req.method === 'GET' && url === '/ai/config') {
      return json(res, () => aiH.getAiConfig());
    }

    // ── POST /ai/config ────────────────────────────────────────────────────
    if (req.method === 'POST' && url === '/ai/config') {
      const body = await readBody(req);
      return json(res, () => aiH.saveAiCfg(JSON.parse(body)));
    }

    // ── POST /ai/test ──────────────────────────────────────────────────────
    if (req.method === 'POST' && url === '/ai/test') {
      const body = await readBody(req);
      return json(res, () => aiH.testAiConnection(JSON.parse(body)));
    }

    // ── POST /ai/chat ──────────────────────────────────────────────────────
    if (req.method === 'POST' && url === '/ai/chat') {
      const body = await readBody(req);
      return json(res, () => aiH.chat(JSON.parse(body)));
    }

    // ── POST /api/feedback ─────────────────────────────────────────────────
    if (req.method === 'POST' && url === '/api/feedback') {
      const body = await readBody(req);
      return json(res, () => feedbackH.submitFeedback(JSON.parse(body)));
    }

    // ── GET/POST /api/health-config ───────────────────────────────────────
    if (url === '/api/health-config') {
      if (req.method === 'GET')
        return json(res, () => healthCfgH.getHealthConfig());
      if (req.method === 'POST') {
        const body = await readBody(req);
        return json(res, () => healthCfgH.saveHealthConfig(JSON.parse(body || '{}')));
      }
    }

    // ── GET/POST /api/sn-health-config — critérios de saúde do Service Now ─────
    if (url === '/api/sn-health-config' || url.startsWith('/api/sn-health-config?')) {
      if (req.method === 'GET') {
        const qp = new URLSearchParams(url.split('?')[1] || '');
        return json(res, () => snHealthCfgH.getSnHealthConfig({ group: qp.get('group') || '' }));
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        return json(res, () => snHealthCfgH.saveSnHealthConfig(JSON.parse(body || '{}')));
      }
    }

    // ── GET/POST /api/indicator-config ──────────────────────────────────────
    if (url.startsWith('/api/indicator-config')) {
      if (req.method === 'GET') {
        const qp = new URLSearchParams(url.split('?')[1] || '');
        return json(res, () => indicatorCfgH.getIndicatorConfig({ project: qp.get('project') || '' }));
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        return json(res, () => indicatorCfgH.saveIndicatorConfig(JSON.parse(body || '{}')));
      }
    }

    // ── GET /api/report-config (must precede /api/report) ─────────────────
    if (url.startsWith('/api/report-config')) {
      if (req.method === 'GET') {
        const qp = new URLSearchParams(url.split('?')[1] || '');
        return json(res, () => reportH.getReportConfig({ project: qp.get('project') || '' }));
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        return json(res, () => reportH.saveReportConfig(JSON.parse(body || '{}')));
      }
    }

    // ── GET/POST /api/burndown-config ──────────────────────────────────────────
    if (url.startsWith('/api/burndown-config')) {
      if (req.method === 'GET') {
        const qp = new URLSearchParams(url.split('?')[1] || '');
        return json(res, () => azureH.getBurndownConfig({ project: qp.get('project') || '' }));
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        return json(res, () => azureH.saveBurndownConfig(JSON.parse(body || '{}')));
      }
    }

    // ── GET /api/report-fields ─────────────────────────────────────────────
    if (req.method === 'GET' && url.startsWith('/api/report-fields')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => azureH.getReportFields({ project: qp.get('project') || '' }));
    }

    // ── GET /api/us-states ─────────────────────────────────────────────────
    if (req.method === 'GET' && url.startsWith('/api/us-states')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => azureH.getUSStates({ project: qp.get('project') || '' }));
    }

    // ── GET /api/report ────────────────────────────────────────────────────
    if (req.method === 'GET' && url.startsWith('/api/report')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => reportH.getReport({
        project:        qp.get('project') || '',
        month:          qp.get('month')   || '',
        groupFields:    (qp.get('groupFields') || '').split(',').filter(f => f),
        agingState:     qp.get('agingState') || 'In Review',
        incidentMonths: qp.get('incidentMonths'),
        deliveryStates: qp.get('deliveryStates') ? qp.get('deliveryStates').split(',').filter(s => s) : null,
        ciFilter:       qp.get('ciFilter') || '',
        refresh:        qp.get('refresh') === '1',
      }));
    }

    // ── GET /api/sn-volume-incidents-xlsx ────────────────────────────────
    if (req.method === 'GET' && url.startsWith('/api/sn-volume-incidents-xlsx')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      const project = qp.get('project') || '';
      const month   = qp.get('month')   || new Date().toISOString().slice(0, 7);
      const xlsx    = await reportH.getVolumeIncidentsXlsx({
        project, month, nMonths: qp.get('nMonths') || '1',
      });
      if (!xlsx) { res.writeHead(404); res.end('Not found'); return; }
      const filename = `incidentes_volume_${project}_${month}.xlsx`.replace(/[^a-zA-Z0-9_.\-]/g, '_');
      res.writeHead(200, {
        'Content-Type':        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length':      xlsx.length,
      });
      res.end(xlsx);
      return;
    }

    // ── GET /api/sn-volume-incidents ──────────────────────────────────────
    if (req.method === 'GET' && url.startsWith('/api/sn-volume-incidents')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => reportH.getVolumeIncidents({
        project:  qp.get('project')  || '',
        month:    qp.get('month')    || new Date().toISOString().slice(0, 7),
        nMonths:  qp.get('nMonths')  || '1',
      }));
    }

    // ── GET /api/sn-incidents ──────────────────────────────────────────────
    if (req.method === 'GET' && url.startsWith('/api/sn-incidents')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => reportH.getIncidents({
        project:     qp.get('project')     || '',
        month:       qp.get('month')       || new Date().toISOString().slice(0, 7),
        mode:        qp.get('mode')        || 'backlog',
        filterField: qp.get('filterField') || '',
        filterValue: qp.get('filterValue') || '',
        ciFilter:    qp.get('ciFilter')     || '',
        group:       qp.get('group')       || '',
      }));
    }

    // ── GET /api/sn-requests ────────────────────────────────────────────────
    if (req.method === 'GET' && url.startsWith('/api/sn-requests')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      const dayMin = qp.get('dayMin'), dayMax = qp.get('dayMax');
      return json(res, () => reportH.getRequests({
        project:     qp.get('project')     || '',
        month:       qp.get('month')       || new Date().toISOString().slice(0, 7),
        mode:        qp.get('mode')        || 'backlog',
        filterField: qp.get('filterField') || '',
        filterValue: qp.get('filterValue') || '',
        ciFilter:    qp.get('ciFilter')     || '',
        dayMin:      dayMin !== null ? parseFloat(dayMin) : undefined,
        dayMax:      dayMax !== null ? parseFloat(dayMax) : undefined,
        group:       qp.get('group')       || '',
      }));
    }

    // ── GET /api/sn-prbs ─────────────────────────────────────────────────────
    if (req.method === 'GET' && url.startsWith('/api/sn-prbs')) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      const dayMin = qp.get('dayMin'), dayMax = qp.get('dayMax');
      return json(res, () => reportH.getPrbs({
        project:     qp.get('project')     || '',
        filterField: qp.get('filterField') || '',
        filterValue: qp.get('filterValue') || '',
        ciFilter:    qp.get('ciFilter')     || '',
        dayMin:      dayMin !== null ? parseFloat(dayMin) : undefined,
        dayMax:      dayMax !== null ? parseFloat(dayMax) : undefined,
        group:       qp.get('group')       || '',
      }));
    }

    // ── GET /api/sn-projects ──────────────────────────────────────────────
    if (req.method === 'GET' && url === '/api/sn-projects') {
      return json(res, () => snH.getAllProjectsSnCfg());
    }

    // ── Instâncias do Service Now (lista sem senha; remover) ──────────────
    if (req.method === 'GET' && url === '/api/sn-instances') {
      return json(res, () => snH.listSnInstances());
    }
    if (req.method === 'POST' && url === '/api/sn-instances/remove') {
      const body = await readBody(req);
      return json(res, async () => {
        const result = snH.removeSnInstance(JSON.parse(body || '{}'));
        if (getAppMode() === 'sn-only') await dashH.buildAndCache();
        return result;
      });
    }

    // ── GET/POST /api/sn-config ────────────────────────────────────────────
    if (url.startsWith('/api/sn-config')) {
      if (req.method === 'GET') {
        const qp = new URLSearchParams(url.split('?')[1] || '');
        return json(res, () => snH.getSnCfg({ project: qp.get('project') || '', instanceId: qp.get('instanceId') || '' }));
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        return json(res, async () => {
          const result = await snH.saveSnCfg(JSON.parse(body || '{}'));
          // Rebuild dashboard when in SN-only mode so the groups filter takes effect immediately
          if (getAppMode() === 'sn-only') {
            await dashH.buildAndCache();
          }
          return result;
        });
      }
    }

    // ── Service Now SSO (login SSO/MFA pelo Edge) ─────────────────────────
    if (req.method === 'GET' && (url === '/api/sn-mcp/status' || url.startsWith('/api/sn-mcp/status?'))) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => snMcpH.getMcpStatus({
        all:        qp.get('all') === '1',
        instanceId: qp.get('instanceId') || undefined,
        ...(qp.has('instance')    ? { instance: qp.get('instance') }       : {}),
        ...(qp.has('mcpUsername') ? { mcpUsername: qp.get('mcpUsername') } : {}),
        ...(qp.has('mcpLoginUrl') ? { mcpLoginUrl: qp.get('mcpLoginUrl') } : {}),
      }));
    }
    if (req.method === 'POST' && url.startsWith('/api/sn-mcp/')) {
      const body   = await readBody(req);
      const params = JSON.parse(body || '{}');
      if (url === '/api/sn-mcp/connect')    return json(res, () => snMcpH.connectMcp(params));
      if (url === '/api/sn-mcp/warmup')     return json(res, () => snMcpH.warmupMcp(params));
      if (url === '/api/sn-mcp/disconnect') return json(res, () => snMcpH.disconnectMcp(params));
    }

    // ── POST /api/sn-test ──────────────────────────────────────────────────
    if (req.method === 'POST' && url === '/api/sn-test') {
      const body = await readBody(req);
      return json(res, () => snH.testSn(JSON.parse(body || '{}')));
    }

    // ── GET /api/sn-groups (uses saved config credentials) ────────────────
    if (req.method === 'GET' && (url === '/api/sn-groups' || url.startsWith('/api/sn-groups?'))) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => snH.fetchGroupsFromConfig({ instanceId: qp.get('instanceId') || '' }));
    }

    // ── GET /api/prb-fields ───────────────────────────────────────────────
    if (req.method === 'GET' && (url === '/api/prb-fields' || url.startsWith('/api/prb-fields?'))) {
      const qp = new URLSearchParams(url.split('?')[1] || '');
      return json(res, () => snH.fetchPrbFields({ project: qp.get('project') || '', instanceId: qp.get('instanceId') || '' }));
    }

    // ── POST /api/sn-groups (raw credentials — onboarding) ────────────────
    if (req.method === 'POST' && url === '/api/sn-groups') {
      const body = await readBody(req);
      return json(res, () => snH.fetchGroups(JSON.parse(body || '{}')));
    }

    // ── POST /api/remove-sn-group ──────────────────────────────────────────
    if (req.method === 'POST' && url === '/api/remove-sn-group') {
      const body = await readBody(req);
      const { group } = JSON.parse(body || '{}');
      return json(res, () => snH.removeSnGroup({ group }));
    }

    // ── GET /api/sn-view ───────────────────────────────────────────────────
    if (req.method === 'GET' && url === '/api/sn-view') {
      return json(res, async () => {
        const snDash = require('./handlers/sn-dashboard');
        const html   = await snDash.buildSnViewHtml();
        return { html };
      });
    }

    // ── GET / — dashboard ──────────────────────────────────────────────────
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(state.html);
  });

  _wireSnMcpLifecycle();

  server.listen(PORT, () => {
    console.log(`\n Dashboard rodando em: http://localhost:${PORT}`);
    console.log(` Servindo arquivos de: ${PUBLIC_DIR}\n`);
  });
}

// Modo SSO: reconstrói o dashboard SN-only quando conecta a sessão de uma instância que aparece
// nele e, ao sair, cancela logins em andamento (fecha o Edge) e para o keep-alive de todas.
function _wireSnMcpLifecycle() {
  const snMcp = require('./snMcp');
  const { dashboardInstances } = require('./handlers/sn-dashboard');
  const wasConnected = {};
  snMcp.events.on('status', s => {
    const inDashboard = dashboardInstances(getCfg()).some(sn => snMcp.keyOf(sn) === s.key);
    const connected = s.state === 'connected';
    if (inDashboard && connected && !wasConnected[s.key] && getAppMode() === 'sn-only') {
      dashH.buildAndCache().catch(e => console.error('[sn-sso] rebuild failed:', e.message));
    }
    wasConnected[s.key] = connected;
  });
  // Instâncias em modo SSO: confere as sessões salvas em background (sem navegador) para já abrir conectado
  getSnInstances()
    .filter(sn => sn.mode === 'mcp' && sn.instance)
    .forEach(sn => snMcp.warmup(sn).catch(() => {}));
  process.on('exit', () => snMcp.shutdown());
  ['SIGINT', 'SIGTERM'].forEach(sig => process.once(sig, () => { snMcp.shutdown(); process.exit(0); }));
}

main().catch(console.error);
