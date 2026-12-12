import 'dotenv/config';
import { configRouter } from './routes/config.ts';
import { campaignsRouter } from './routes/campaigns.ts';
import { sessionControlRouter } from './sessionStart.ts';
import { compendiumRouter } from './routes/compendium.ts';
import { adventuresRouter } from './routes/adventures.ts';
import { mapsRouter } from './routes/maps.ts';
import { adminRouter } from './routes/admin.ts';
import { testBattleRouter } from './routes/testBattle.ts';
import { spellsRouter } from './routes/spells.ts';
import { tilesetsRouter } from './routes/tilesets.ts';
import { creaturesRouter } from './routes/creatures.ts';
import { propsRouter } from './routes/props.ts';
import { iconsRouter } from './routes/icons.ts';
import { calendarThemesRouter } from './routes/calendarThemes.ts';
import { debugPerfRouter } from './routes/debugPerf.ts';
import { debugResolveRouter } from './routes/debugResolve.ts';
import { debugEventsRouter } from './routes/debugEvents.ts';
import { debugXpRouter } from './routes/debugXp.ts';
import { licensesRouter } from './routes/licenses.ts';
import { modelsRouter } from './routes/models.ts';
import { productsRouter } from './routes/products.ts';
import { narrationRouter } from './routes/narration.ts';
import { npcFacesRouter } from './routes/npcFaces.ts';
import { bugReportsRouter } from './routes/bugReports.ts';
import { musicRouter, jukeboxRouter } from './routes/jukebox.ts';
import { loadingScreensRouter } from './routes/loadingScreens.ts';
import authRouter from './presentation/routes/AuthRoutes.ts';
import userRouter from './presentation/routes/UserRoutes.ts';
import { app, httpServer } from './state.ts';
import { registerSocketHandlers } from './socketHandlers/index.ts';
import { installCrashLog, logError } from './logger.ts';
import { LLM_STUB } from './providers/stub.ts';
import { setBilling } from './usage.ts';
import { primeGate } from './coGm/gate.ts';
import { gmRouter } from './coGm/gmRoutes.ts';
import { discordRouter } from './discord/routes.ts';
import { boardRouter } from './storyboard/editRoutes.ts';
import { billing } from './credits.ts';
import { scopeCampaignRequest } from './requestScope.ts';
import { resumeWorldGen } from './worldGen.ts';
import { resumeContinents } from './continentGen.ts';
import { resumeWaterNames } from './waterNames.ts';
import { resumeCrawlGen } from './dungeon/crawlGen.ts';

app.use('/api/config', configRouter);
// Before the campaign routers: every call about one game is tagged with it (credits, usage log).
app.use('/api/campaigns/:id', scopeCampaignRequest);
app.use('/api/campaigns', campaignsRouter);
app.use('/api/campaigns', gmRouter);
app.use('/api/campaigns', discordRouter);
app.use('/api/campaigns', boardRouter);
app.use('/api/campaigns', mapsRouter);
app.use('/api/admin', adminRouter);
app.use('/api/test-battle', testBattleRouter);
app.use('/api/compendium', compendiumRouter);
app.use('/api/adventures', adventuresRouter);
app.use('/api/spells', spellsRouter);
app.use('/api/tilesets', tilesetsRouter);
app.use('/api/creatures', creaturesRouter);
app.use('/api/props', propsRouter);
app.use('/api/icons', iconsRouter);
app.use('/api/calendar-themes', calendarThemesRouter);
app.use('/api/debug/perf-log', debugPerfRouter);
app.use('/api/debug/resolve', debugResolveRouter);
app.use('/api/debug/events', debugEventsRouter);
app.use('/api/debug/xp', debugXpRouter);
// The client can't read api/.env — DEBUG_MODE gates its dev tools, so it asks here.
app.get('/api/debug/mode', (_req, res) => { res.json({ debugMode: process.env.DEBUG_MODE === 'true' }); });
app.use('/api/licenses', licensesRouter);
app.use('/api/models', modelsRouter);
app.use('/api/products', productsRouter);
app.use('/api/narration', narrationRouter);
app.use('/api/npc-faces', npcFacesRouter);
app.use('/api/bug-reports', bugReportsRouter);
app.use('/api/music', musicRouter);
app.use('/api/campaigns', jukeboxRouter);
app.use('/api/campaigns', sessionControlRouter);
app.use('/api/loading', loadingScreensRouter);
app.use('/api', authRouter);
app.use('/api', userRouter);

installCrashLog();
// SaaS charges every game's model calls to its owner's credits (credits.ts). Desktop never does.
if (process.env.DEPLOY_TARGET === 'saas') setBilling(billing);
registerSocketHandlers();
// Before the first connection: co-GM games' AI switches, which the sync provider checks read (coGm/gate.ts). A miss
// still can't reach a model — each call re-reads its game's world.json — so a failure here only logs.
await primeGate().catch(err => logError('index:primeGate', err));

const PORT = 3001;
// The app-wide unlock gate runs off the licenses.json file check, not this table — don't block boot on MySQL.
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`api listening on :${PORT}`);
  // Says plainly which mode this server is in — a test run that expects the stub but silently
  // reaches a real model costs money (and contacts an external service) without saying so.
  console.log(LLM_STUB ? '[llm] STUB mode — no model calls will be made' : '[llm] live models — real API calls');
  // A restart mid-generation leaves a campaign's world half-built — finish it.
  void resumeWorldGen();
  void resumeContinents();
  void resumeWaterNames();
  void resumeCrawlGen();
});
