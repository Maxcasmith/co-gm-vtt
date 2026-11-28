import { useEffect, useRef, useState } from 'react';
import { gamePasswordFor, saveCreatedLogin } from './login.ts';
import type { WorldMeta } from 'shared';
import { DEFAULT_HOUSE_RULES, CLASS_FEATURES, TEST_BATTLE_GOLD, WEAPON_MASTERY_KEY, fixedTools } from 'shared';
import { blankAttributes, CharacterProvider, useCharacter, type AttributeMethod } from './character-creation/CharacterContext.tsx';
import { Button } from './components/Button/Button.tsx';
import { Journey } from './components/Journey/Journey.tsx';
import CreationLayout from './character-creation/CreationLayout.tsx';
import ProfileTab from './character-creation/ProfileTab.tsx';
import ClassTab from './character-creation/ClassTab.tsx';
import ClassFeaturesTab, { hasClassFeaturesStep } from './character-creation/ClassFeaturesTab.tsx';
import SpeciesTab from './character-creation/SpeciesTab.tsx';
import AttributesTab from './character-creation/AttributesTab.tsx';
import InfoTab from './character-creation/InfoTab.tsx';
import SkillPicker from './character-creation/SkillPicker.tsx';
import SpellsTab from './character-creation/SpellsTab.tsx';
import LanguagesTab from './character-creation/LanguagesTab.tsx';
import ShopTab from './character-creation/ShopTab.tsx';
import FinishedTab from './character-creation/FinishedTab.tsx';
import { BACKGROUND_SKILLS, BACKGROUND_FEAT, FEAT_SPELL_GRANTS, speciesSpellGrant } from './character-creation/srd.ts';
import { TEST_BATTLE_HOME } from './testBattle.ts';
import './app.css';
import { genId } from './genId.ts';
import { useAppMeta } from './AppMetaContext.tsx';
import { CharacterDownloads } from './characterSheet/CharacterDownloads.tsx';
import { decodeCharacterFile, keepsStats, snapshotOf } from './character-creation/characterFile.ts';
import { uploadPortrait } from './character-creation/uploadPortrait.ts';

type Tab = 'profile' | 'class' | 'classFeatures' | 'species' | 'attributes' | 'skills' | 'languages' | 'spells' | 'shop' | 'info' | 'finished';

interface Props {
  campaignId: string;
  /** Admin Test Battle: saves into the roster campaign, point buy only and uncapped, and returns to the Test Battle page. */
  testBattle?: boolean;
}

const API = `http://${window.location.hostname}:3001`;

// ── inner page (needs context) ────────────────────────────────────────────────

function CreatePageInner({ campaignId, campaignName, isCampaign, attributeMethods, testBattle }: { campaignId: string; campaignName: string; isCampaign: boolean; attributeMethods: typeof DEFAULT_HOUSE_RULES.attributeMethods; testBattle: boolean }) {
  const c = useCharacter();
  // A campaign character's storyboard is made from their backstory — none, no storyboard (POST /party refuses too).
  const backstoryRequired = useAppMeta().storyboards && isCampaign && !testBattle;
  const hasClassFeatures = c.characterClass ? hasClassFeaturesStep(c.characterClass) : false;
  // A non-caster class still gets the Spells step when an Origin feat grants spells (Magic
  // Initiate via Background, or a Human's Versatile pick) or its lineage grants cantrips —
  // SpellsTab handles feat-only and lineage-only pools.
  const hasFeatSpells = !!speciesSpellGrant(c.species, c.subspecies) ||
    [c.background ? BACKGROUND_FEAT[c.background] : undefined, c.species === 'Human' ? c.speciesOriginFeat : undefined]
      .some(name => !!name && name in FEAT_SPELL_GRANTS);
  const hasSpellcasting = hasFeatSpells ||
    (CLASS_FEATURES[c.characterClass] ?? []).some(f => f.name === 'Spellcasting' || f.name === 'Pact Magic');
  const successDialogRef = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [createdPassword, setCreatedPassword] = useState('');
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loadNotice, setLoadNotice] = useState('');
  // The roster is never joined as — no password to ask for.
  useEffect(() => { if (testBattle) c.set('password', 'test-battle'); }, [testBattle]); // eslint-disable-line react-hooks/exhaustive-deps


  const steps: Tab[] = [
    'profile',
    'class',
    ...(hasClassFeatures ? ['classFeatures' as const] : []),
    'species',
    'attributes',
    'skills',
    'languages',
    ...(hasSpellcasting ? ['spells' as const] : []),
    'shop',
    'info',
    'finished',
  ];
  const stepIndex = steps.indexOf(c.activeTab);

  function titleFor(tab: Tab): string {
    switch (tab) {
      case 'profile': return 'Profile';
      case 'class': return 'Class';
      case 'classFeatures': return 'Class Features';
      case 'species': return 'Species';
      case 'attributes': return 'Attributes';
      case 'skills': return 'Skills';
      case 'languages': return 'Languages';
      case 'spells': return 'Spells';
      case 'shop': return 'Shop';
      case 'info': return 'Info';
      case 'finished': return 'Finished';
    }
  }

  function goNext() {
    if (stepIndex < steps.length - 1) c.set('activeTab', steps[stepIndex + 1]!);
  }

  const canCreate = c.name.trim() !== '' && c.password.trim() !== '' && c.attributesComplete
    && (!backstoryRequired || c.backstory.trim() !== '');

  async function handleCreate() {
    if (!canCreate) return;
    setSaving(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/campaigns/${campaignId}/party`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: c.id,
          name: c.name,
          password: c.password,
          species: c.species,
          background: c.background,
          class: c.characterClass,
          ...(c.subspecies ? { subspecies: c.subspecies } : {}),
          ...(c.draconicAncestry ? { draconicAncestry: c.draconicAncestry } : {}),
          speciesOriginFeat: c.speciesOriginFeat,
          backstory: c.backstory,
          ...(c.storyboardMusic ? { storyboardMusic: c.storyboardMusic } : {}),
          ...(c.gender ? { gender: c.gender } : {}),
          ...(c.voice ? { voice: c.voice } : {}),
          ...(c.appearance.trim() ? { appearance: c.appearance.trim() } : {}),
          stats: c.toStats(),
          skillProficiencies: [
            ...(BACKGROUND_SKILLS[c.background] ?? []),
            ...Object.keys(c.skillProficiencies),
          ],
          toolProficiencies: [...new Set([...Object.keys(fixedTools(c.characterClass, c.background)), ...Object.keys(c.toolProficiencies)])],
          expertiseSkills: c.expertiseSkills,
          languages: ['Common', ...c.languages],
          fightingStyle: c.fightingStyle,
          classOrder: c.classOrder,
          invocations: c.invocations,
          ...(c.weaponMasteries.length ? { featureChoices: { [WEAPON_MASTERY_KEY]: c.weaponMasteries } } : {}),
          portraitPath: c.portraitPath,
          tokenPath: c.tokenPath,
          inventory: c.inventory,
          gold: c.gold,
          spells: Object.keys(c.learnedSpells),
          spellSources: c.learnedSpells,
          level: 1,
          proficiencyBonus: 2,
          campaignId,
          gamePassword: gamePasswordFor(campaignId),
          creationSnapshot: snapshotOf(c.draft),
        }),
      });
      const data = await r.json() as { id?: string; token?: string; error?: string };
      if (data.error || !data.id || !data.token) throw new Error(data.error ?? 'Failed to create character');
      // Logged straight in as the new character — the lobby's Join goes into the game. (The Test
      // Battle roster is never played from: its stage mints a login per sitting.)
      if (!testBattle) saveCreatedLogin(campaignId, { id: data.id, name: c.name, portraitPath: c.portraitPath }, data.token);

      setCreatedPassword(c.password);
      successDialogRef.current?.showModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create character');
    } finally {
      setSaving(false);
    }
  }

  // A downloaded character file, loaded into this creator (stats only when keepsStats says so).
  async function handleLoadFile(file: File) {
    setLoadNotice('');
    if (!file.name.toLowerCase().endsWith('.character')) { setLoadNotice('Only .character files can be loaded.'); return; }
    const loaded = decodeCharacterFile(await file.text());
    if (!loaded) { setLoadNotice("That isn't a character file."); return; }
    const keepStats = keepsStats(loaded, attributeMethods, testBattle);
    const firstMethod: AttributeMethod = attributeMethods.diceRoll ? 'roll' : attributeMethods.pointBuy ? 'pointBuy' : 'standardArray';
    c.load({ ...loaded.draft, ...(keepStats ? {} : blankAttributes(firstMethod)), portraitPath: '', tokenPath: '', storyboardMusic: null, activeTab: 'finished' });
    const notes = [`Loaded ${loaded.draft.name || 'character'}.`];
    if (!keepStats) notes.push('This game makes ability scores differently, so set them again on the Attributes step.');
    // Portrait paths belong to the old game and id — upload it again under this one.
    if (loaded.draft.portraitBase64) {
      try {
        const { portraitPath, tokenPath } = await uploadPortrait(campaignId, c.id, loaded.draft.portraitBase64);
        c.set('portraitPath', portraitPath);
        c.set('tokenPath', tokenPath);
      } catch {
        notes.push('The portrait could not be uploaded — add it again on the Profile step.');
      }
    }
    setLoadNotice(notes.join(' '));
  }

  function copyPassword() {
    void navigator.clipboard.writeText(createdPassword);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Journey
      wordmark={campaignName}
      steps={steps.map(tab => ({ key: tab, label: titleFor(tab) }))}
      step={c.activeTab}
      onStepChange={tab => c.set('activeTab', tab)}
      railClickable
      exitHref={testBattle ? TEST_BATTLE_HOME : `/${campaignId}/lobby`}
      cancelTitle="Discard character?"
      sideActions={<>
        <input ref={fileInputRef} type="file" accept=".character" className="character-file-input"
          onChange={e => { const f = e.target.files?.[0]; if (f) void handleLoadFile(f); e.target.value = ''; }} />
        <Button variant="outline" color="secondary" onClick={() => fileInputRef.current?.click()} disabled={saving}>
          Upload character
        </Button>
      </>}
      actions={c.activeTab === 'finished' ? (
        <Button onClick={handleCreate} disabled={!canCreate || saving}>
          {saving ? 'Creating…' : 'Create Character'}
        </Button>
      ) : (
        <Button onClick={goNext}>Next</Button>
      )}
    >
      <h1 className="modal-title">{titleFor(c.activeTab)}</h1>
      {loadNotice && <p className="character-load-notice">{loadNotice}</p>}
      <CreationLayout>
        {c.activeTab === 'class' ? <ClassTab />
          : c.activeTab === 'classFeatures' && hasClassFeatures ? <ClassFeaturesTab />
          : c.activeTab === 'species' ? <SpeciesTab />
          : c.activeTab === 'attributes' ? <AttributesTab attributeMethods={attributeMethods} uncapped={testBattle} />
          : c.activeTab === 'skills' ? <SkillPicker />
          : c.activeTab === 'languages' ? <LanguagesTab />
          : c.activeTab === 'info' ? <InfoTab campaignId={campaignId} showBackstory={isCampaign} />
          : c.activeTab === 'spells' && hasSpellcasting ? <SpellsTab />
          : c.activeTab === 'shop' ? <ShopTab />
          : c.activeTab === 'finished' ? <FinishedTab error={error} backstoryRequired={backstoryRequired} />
          : <ProfileTab campaignId={campaignId} attributeMethods={attributeMethods} simple={testBattle} />}
      </CreationLayout>

      {/* success */}
      <dialog ref={successDialogRef} className="modal">
        <h2 className="modal-title">Character Created</h2>
        <p className="modal-body-text">Save your password — you will need it to join as this character.</p>
        <div className="password-reveal">
          <code className="password-code">{createdPassword}</code>
          <Button variant="ghost" className="btn-copy" onClick={copyPassword}>
            {copied ? '✓ Copied' : 'Copy'}
          </Button>
        </div>
        {createdPassword && <CharacterDownloads campaignId={campaignId} characterId={c.id} />}
        <div className="modal-actions">
          <Button navigate={testBattle ? TEST_BATTLE_HOME : `/${campaignId}/lobby`}>Done</Button>
        </div>
      </dialog>
    </Journey>
  );
}

// ── outer shell (fetches meta, provides context) ──────────────────────────────

export default function PlayerCreatePage({ campaignId, testBattle = false }: Props) {
  const [meta, setMeta] = useState<WorldMeta | null>(null);
  const charId = useRef(genId()).current;

  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}`)
      .then(r => r.json())
      .then((m: WorldMeta) => setMeta(m))
      .catch(() => {});
    // A finished crawl takes no new characters (POST /party refuses too) — reached anyway (an old link), off to its Hall of Fame.
    fetch(`${API}/api/campaigns/${campaignId}/hall-of-fame`)
      .then(r => r.json())
      .then((d: { ending: unknown }) => { if (d.ending) window.location.replace(`/${campaignId}/hall-of-fame`); })
      .catch(() => {});
  }, [campaignId]);

  if (!meta) {
    return <div className="error">Loading campaign…</div>;
  }

  const attributeMethods = testBattle
    ? { diceRoll: false, pointBuy: true, standardArray: false }
    : meta.houseRules?.attributeMethods ?? DEFAULT_HOUSE_RULES.attributeMethods;
  const initialAttributeMethod: AttributeMethod =
    attributeMethods.diceRoll ? 'roll' : attributeMethods.pointBuy ? 'pointBuy' : 'standardArray';

  return (
    <CharacterProvider id={charId} initialAttributeMethod={initialAttributeMethod} {...(testBattle ? { initialGold: TEST_BATTLE_GOLD } : {})}>
      <CreatePageInner campaignId={campaignId} campaignName={meta.name} isCampaign={meta.type === 'campaign'} attributeMethods={attributeMethods} testBattle={testBattle} />
    </CharacterProvider>
  );
}
