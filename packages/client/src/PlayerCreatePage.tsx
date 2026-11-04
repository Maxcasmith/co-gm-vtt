import { useEffect, useRef, useState } from 'react';
import { gamePasswordFor, saveCreatedLogin } from './login.ts';
import type { WorldMeta } from 'shared';
import { DEFAULT_HOUSE_RULES, CLASS_FEATURES, TEST_BATTLE_GOLD, WEAPON_MASTERY_KEY, fixedTools } from 'shared';
import { CharacterProvider, useCharacter, type AttributeMethod } from './character-creation/CharacterContext.tsx';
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

  const canCreate = c.name.trim() !== '' && c.password.trim() !== '' && c.attributesComplete;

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
          ...(c.gender ? { gender: c.gender } : {}),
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
      actions={c.activeTab === 'finished' ? (
        <Button onClick={handleCreate} disabled={!canCreate || saving}>
          {saving ? 'Creating…' : 'Create Character'}
        </Button>
      ) : (
        <Button onClick={goNext}>Next</Button>
      )}
    >
      <h1 className="modal-title">{titleFor(c.activeTab)}</h1>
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
          : c.activeTab === 'finished' ? <FinishedTab error={error} />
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
