import { useEffect, useState } from "react";
import type { Character, CharacterClassLevel, CharacterStoryboard, Goal, HouseRules, StoryboardQueuePayload, WorldMeta, Picks, SpellAcEffect } from "shared";
import { HIT_DICE, calcACBreakdown, characterClasses, DEFAULT_HOUSE_RULES, classLabel, XP_THRESHOLDS, proficiencyBonusForLevel, exhaustionPenalty, EXHAUSTION_MAX, flattenInventory, isArmor, isWeapon, isOrb, ladderKind, hasHeroicInspiration } from "shared";
import { on, dispatch } from "./events.ts";
import { Button } from "./components/Button/Button.tsx";
import { API, modNum } from "./characterSheet/helpers.tsx";
import { AbilitiesTab } from "./characterSheet/AbilitiesTab.tsx";
import { FeaturesTab } from "./characterSheet/FeaturesTab.tsx";
import { InventoryTab } from "./characterSheet/InventoryTab.tsx";
import { SpellsTab } from "./characterSheet/SpellsTab.tsx";
import { ScoresTab } from "./characterSheet/ScoresTab.tsx";
import { AITab } from "./characterSheet/AITab.tsx";
import { InfoTab } from "./characterSheet/InfoTab.tsx";
import { GoalsTab } from "./characterSheet/GoalsTab.tsx";
import { SkillsTab } from "./characterSheet/SkillsTab.tsx";
import StoryboardOverlay from "./StoryboardOverlay.tsx";
import { LevelUpScreen } from "./characterSheet/LevelUpScreen.tsx";
import { WeaponDetail } from "./characterSheet/WeaponDetail.tsx";
import { ArmorDetail } from "./characterSheet/ArmorDetail.tsx";
import { WandDetail } from "./characterSheet/WandDetail.tsx";
import { FocusDetail } from "./characterSheet/FocusDetail.tsx";
import { CharacterDownloads } from "./characterSheet/CharacterDownloads.tsx";
import { Tooltip } from "./components/Tooltip/Tooltip.tsx";

type SheetTab = "abilities" | "skills" | "features" | "inventory" | "spells" | "ai" | "scores" | "info" | "goals" | "download";

interface Props {
  character: Character;
  /** Spells holding their AC up right now (character:acEffects). */
  acEffects: SpellAcEffect[];
  currentHp?: number;
  maxHp?: number;
  tempHp?: number;
  sessionActive: boolean;
  onBattleMap: boolean;
  goals: Goal[];
  /** Someone in your group is online to trade with. */
  canTrade: boolean;
}

// "ai", "scores" and "download" must stay last, in this order — keep any future tab additions above them.
const TAB_ORDER: { id: SheetTab; label: string }[] = [
  { id: "abilities", label: "Abilities" },
  { id: "inventory", label: "Inventory" },
  { id: "spells", label: "Spells" },
  { id: "features", label: "Features" },
  { id: "skills", label: "Skills" },
  { id: "goals", label: "Goals" },
  { id: "info", label: "Info" },
  { id: "ai", label: "Combat AI" },
  { id: "scores", label: "Scores" },
  { id: "download", label: "Download" },
];

export default function CharacterSheetOverlay({
  character,
  acEffects,
  currentHp,
  maxHp,
  tempHp,
  sessionActive,
  onBattleMap,
  goals,
  canTrade,
}: Props) {
  const [visible, setVisible] = useState(false);
  const [tab, setTab] = useState<SheetTab>("abilities");
  const [playingBackstory, setPlayingBackstory] = useState<CharacterStoryboard | null>(null);
  const [levelingUp, setLevelingUp] = useState(false);
  // A weapon's or wand's own page swapped in for the sheet, by id — read fresh from the inventory each render, so a
  // rename, a legend or a respect change shows while it's open.
  const [detailId, setDetailId] = useState<string | null>(null);
  const hasSpells = (character.spells?.length ?? 0) > 0;
  // The Info tab is the backstory/storyboard tab — campaign-only (one-shots, modules and
  // dungeon-crawls don't carry a character arc the same way).
  const [worldType, setWorldType] = useState<WorldMeta["type"] | null>(null);
  const [houseRules, setHouseRules] = useState<HouseRules>(DEFAULT_HOUSE_RULES);
  // Refetched on every open, not just mount: a one-shot fetch that failed (API restarting while the
  // page loaded) left worldType null and hid the Info tab until a full reload. A failed refetch
  // keeps the last known type rather than wiping it.
  useEffect(() => {
    if (!visible) return;
    fetch(`${API}/api/campaigns/${character.campaignId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((m: WorldMeta | null) => {
        if (!m) return;
        setWorldType(m.type);
        setHouseRules({ ...DEFAULT_HOUSE_RULES, ...m.houseRules });
      })
      .catch(() => {});
  }, [character.campaignId, visible]);
  const TABS = TAB_ORDER.filter((t) => (t.id !== "spells" || hasSpells) && (t.id !== "goals" || worldType !== "dungeon-crawl"));
  const [combatActive, setCombatActive] = useState(false);
  const [isMyTurn, setIsMyTurn] = useState(false);
  const [actionAvailable, setActionAvailable] = useState(true);
  const [bonusActionAvailable, setBonusActionAvailable] = useState(true);
  const [reactionAvailable, setReactionAvailable] = useState(true);
  useEffect(
    () =>
      on("vtt:combat:state", ({ active }) => {
        setCombatActive(active);
        if (!active) {
          setIsMyTurn(false);
          setActionAvailable(true);
          setBonusActionAvailable(true);
          setReactionAvailable(true);
        }
      }),
    [],
  );
  useEffect(
    () =>
      on("vtt:combat:turn", ({ actorName, resync }) => {
        const mine = actorName === character.name;
        setIsMyTurn(mine);
        // A resync re-announces the turn already running — what's spent stays spent.
        if (mine && !resync) {
          setActionAvailable(true);
          setBonusActionAvailable(true);
          setReactionAvailable(true);
        }
      }),
    [character.name],
  );
  useEffect(
    () => on("vtt:combat:action:spent", () => setActionAvailable(false)),
    [],
  );
  useEffect(
    () =>
      on("vtt:combat:bonusAction:spent", () => setBonusActionAvailable(false)),
    [],
  );
  useEffect(
    () => on("vtt:combat:reaction:spent", () => setReactionAvailable(false)),
    [],
  );
  const [currentXp, setCurrentXp] = useState(character.xp ?? 0);
  // XP banked at the last Long Rest — all the "level up only after a Long Rest" house rule counts.
  const [restedXp, setRestedXp] = useState(character.xpAtLastLongRest ?? 0);
  useEffect(() => setRestedXp(character.xpAtLastLongRest ?? 0), [character.xpAtLastLongRest]);

  const [currentLevel, setCurrentLevel] = useState(character.level ?? 1);
  const [profBonus, setProfBonus] = useState(
    character.proficiencyBonus ?? proficiencyBonusForLevel(character.level ?? 1),
  );
  const hitDie = HIT_DICE[character.class] ?? 8;
  const conMod = modNum(character.stats.con);
  const [currentMaxHp, setCurrentMaxHp] = useState(
    character.maxHp ?? hitDie + conMod,
  );
  const [currentClasses, setCurrentClasses] = useState<CharacterClassLevel[]>(() =>
    characterClasses(character),
  );
  useEffect(() => {
    setCurrentXp(character.xp ?? 0);
  }, [character.xp]);
  useEffect(() => {
    setCurrentLevel(character.level ?? 1);
    setProfBonus(
      character.proficiencyBonus ?? proficiencyBonusForLevel(character.level ?? 1),
    );
  }, [character.level, character.proficiencyBonus]);
  useEffect(() => {
    setCurrentMaxHp(character.maxHp ?? hitDie + conMod);
  }, [character.maxHp, hitDie, conMod]);
  useEffect(() => {
    setCurrentClasses(characterClasses(character));
  }, [character.classes, character.class, character.level]);

  // The server validates and applies the level-up and rolls the HP (api socketHandlers/levelUp.ts);
  // GamePage relays both ways. On success the refetched character updates the sheet.
  function handleLevelUp(className: string, picks: Picks): Promise<string | null> {
    return new Promise(resolve => {
      const unsub = on("vtt:character:levelUp:result", result => {
        unsub();
        if (!result.ok) { resolve(result.error); return; }
        dispatch("vtt:character:refetch", {});
        setLevelingUp(false);
        resolve(null);
      });
      dispatch("vtt:character:levelUp", { className, picks });
    });
  }

  useEffect(() => {
    const unsubOpen = on("vtt:sheet:opened", () => setVisible(true));
    const unsubClose = on("vtt:sheet:closed", () => {
      setVisible(false);
      setPlayingBackstory(null);
      setLevelingUp(false);
      setDetailId(null);
    });
    return () => {
      unsubOpen();
      unsubClose();
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        // On an item's page, Escape goes back to the sheet first.
        if (detailId) setDetailId(null);
        else dispatch("vtt:sheet:closed", {});
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, detailId]);

  if (!visible) return null;

  if (playingBackstory) {
    const queue: StoryboardQueuePayload = {
      entries: [{ characterId: character.id, characterName: character.name, slides: playingBackstory.slides, ...(playingBackstory.film ? { film: playingBackstory.film } : {}), ...(character.voice ? { voice: character.voice } : {}),
        ...(character.storyboardMusic ? { music: character.storyboardMusic.url } : {}) }],
    };
    return <StoryboardOverlay queue={queue} campaignId={character.campaignId} onDone={() => setPlayingBackstory(null)} />;
  }

  if (levelingUp) {
    return (
      <LevelUpScreen
        character={character}
        classes={currentClasses}
        fromLevel={currentLevel}
        toLevel={currentLevel + 1}
        currentMaxHp={currentMaxHp}
        conMod={conMod}
        levelUpHpMode={houseRules.levelUpHp}
        freeMulticlass={houseRules.freeMulticlass}
        onConfirm={handleLevelUp}
        onClose={() => setLevelingUp(false)}
      />
    );
  }

  const detail = detailId ? flattenInventory(character.inventory ?? []).find((i) => i.id === detailId) : undefined;
  if (detail && isWeapon(detail)) {
    return (
      <WeaponDetail
        weapon={detail}
        inventory={character.inventory ?? []}
        characterId={character.id}
        canEdit={sessionActive}
        onBack={() => setDetailId(null)}
      />
    );
  }
  if (detail && isArmor(detail)) {
    return (
      <ArmorDetail
        armor={detail}
        inventory={character.inventory ?? []}
        characterId={character.id}
        canEdit={sessionActive}
        onBack={() => setDetailId(null)}
      />
    );
  }
  if (detail?.wandCore) {
    return (
      <WandDetail
        wand={{ ...detail, wandCore: detail.wandCore }}
        characterId={character.id}
        canEdit={sessionActive}
        onBack={() => setDetailId(null)}
      />
    );
  }

  if (detail && (isOrb(detail) || ladderKind(detail))) {
    return <FocusDetail focus={detail} characterId={character.id} onBack={() => setDetailId(null)} />;
  }

  const displayMax = maxHp ?? currentMaxHp;
  const displayCurrent = currentHp ?? character.currentHp ?? displayMax;
  const displayTempHp = tempHp ?? character.tempHp ?? 0;

  const acBreakdown = calcACBreakdown(character, acEffects);
  const ac = acBreakdown.total;
  const acTooltip = "Armor Class\n" +
    acBreakdown.parts
      .map((p) => `${p.label}: ${p.value >= 0 ? "+" : ""}${p.value}`)
      .join("\n") + `\nTotal: ${ac}`;

  const portraitCharId = character.portraitPath
    ? (character.portraitPath.split("/")[1] ?? character.id)
    : character.id;
  const portraitUrl = character.portraitPath
    ? `${API}/api/campaigns/${character.campaignId}/party/${portraitCharId}/portrait`
    : null;

  return (
    <div className="sheet-scrim">
      <div className="sheet-panel">
        <div className="sheet-topbar sheet-topbar--panel">
          {portraitUrl ? (
            <img
              className="sheet-portrait"
              src={portraitUrl}
              alt={character.name}
            />
          ) : (
            <div className="sheet-portrait-placeholder" />
          )}
          <div className="sheet-identity">
            <p className="sheet-name">{character.name}</p>
            <p className="sheet-subtitle">
              {classLabel({ ...character, classes: currentClasses })} · {character.species} · {character.background}
            </p>
            {hasHeroicInspiration(character) && (
              <Tooltip as="p" text="Spend it to reroll a failed d20 test — the new roll stands" className="sheet-inspiration">
                <span className="sheet-inspiration-star" aria-hidden="true">★</span>
                Heroic Inspiration
              </Tooltip>
            )}
          </div>
          <Button
            variant="ghost"
            className={`sheet-rest-btn${combatActive || !sessionActive ? " sheet-rest-btn--disabled" : ""}`}
            disabled={combatActive || !sessionActive}
            onClick={
              combatActive || !sessionActive
                ? undefined
                : () => {
                  dispatch("vtt:sheet:closed", {});
                  dispatch("vtt:rest:request", {});
                }
            }
          >
            Rest
          </Button>
          <Button
            variant="outline"
            color="secondary"
            className="sheet-close"
            onClick={() => dispatch("vtt:sheet:closed", {})}
            aria-label="Close"
          >
            ×
          </Button>
        </div>

        <div className="sheet-hp-strip">
          <span className="sheet-hp-strip-label">HP</span>
          <span
            className={`sheet-hp-strip-value${displayCurrent < displayMax ? " sheet-hp-strip-value--damaged" : ""}`}
          >
            {displayCurrent} / {displayMax}
          </span>
          {displayTempHp > 0 && (
            <span className="sheet-hp-strip-temp">+{displayTempHp} temp</span>
          )}
          <span className="sheet-hp-strip-sep" />
          <Tooltip className="sheet-hp-strip-label" text={acTooltip}>
            AC
          </Tooltip>
          <Tooltip className="sheet-hp-strip-value" text={acTooltip}>
            {ac}
          </Tooltip>
          <span className="sheet-hp-strip-sep" />
          <span className="sheet-hp-strip-label">INIT</span>
          <span className="sheet-hp-strip-value">
            {(() => {
              const n =
                modNum(character.stats.dex) + (character.initiativeBonus ?? 0);
              return n >= 0 ? `+${n}` : `${n}`;
            })()}
          </span>
          {(character.exhaustion ?? 0) > 0 && (
            <>
              <span className="sheet-hp-strip-sep" />
              <Tooltip
                className="sheet-hp-strip-label"
                text={`Exhaustion\n${exhaustionPenalty(character.exhaustion)} to every d20 test, ${exhaustionPenalty(character.exhaustion) * 2.5} ft speed. A long rest removes one level; level ${EXHAUSTION_MAX} is death.`}
              >
                EXHAUSTION
              </Tooltip>
              <span className="sheet-hp-strip-value sheet-hp-strip-value--damaged">{character.exhaustion}</span>
            </>
          )}
          <span className="sheet-hp-strip-sep" />
          <span className="sheet-hp-strip-label">PROF</span>
          <span className="sheet-hp-strip-value">+{profBonus}</span>
          {(() => {
            const nextThreshold = XP_THRESHOLDS[currentLevel] ?? null;
            const usableXp = houseRules.levelUpOnlyAfterLongRest ? Math.min(currentXp, restedXp) : currentXp;
            const canLevel =
              nextThreshold !== null &&
              !combatActive &&
              usableXp >= nextThreshold &&
              currentLevel < 20;
            const levelUpHint = combatActive
              ? "You can't level up during combat"
              : nextThreshold !== null && currentXp >= nextThreshold && !canLevel
                ? "Take a Long Rest to level up"
                : undefined;
            const levelFloor = XP_THRESHOLDS[currentLevel - 1] ?? 0;
            const barMax =
              nextThreshold !== null ? nextThreshold - levelFloor : 1;
            const barVal =
              nextThreshold !== null
                ? Math.min(currentXp - levelFloor, barMax)
                : barMax;
            return (
              <div className={`sheet-xp${canLevel ? " sheet-xp--ready" : ""}`}>
                <progress
                  className="sheet-xp-bar"
                  max={barMax}
                  value={barVal}
                />
                <span className="sheet-xp-label">
                  {currentXp.toLocaleString()} /{" "}
                  {nextThreshold !== null
                    ? nextThreshold.toLocaleString()
                    : "—"}{" "}
                  XP
                </span>
                {currentLevel < 20 && (
                  <Tooltip
                    as={Button}
                    text={levelUpHint}
                    variant="ghost"
                    className={`sheet-levelup-btn${canLevel ? " sheet-levelup-btn--ready" : ""}`}
                    disabled={!canLevel}
                    onClick={() => setLevelingUp(true)}
                  >
                    LEVEL UP
                  </Tooltip>
                )}
              </div>
            );
          })()}
        </div>

        <div className="sheet-tabs">
          {TABS.map((t) => (
            <Button
              key={t.id}
              variant="ghost"
              className={`sheet-tab${tab === t.id ? " sheet-tab--active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </Button>
          ))}
        </div>

        <div className="sheet-content">
          {tab === "abilities" && <AbilitiesTab character={character} />}
          {tab === "features" && (
            <FeaturesTab
              character={character}
              combatActive={combatActive}
              canAction={isMyTurn && actionAvailable}
              canBonusAction={isMyTurn && bonusActionAvailable}
            />
          )}
          {tab === "inventory" && (
            <InventoryTab character={character} sessionActive={sessionActive} onBattleMap={onBattleMap} onOpenDetail={setDetailId} canTrade={canTrade && !combatActive}
              castCtx={{ character, combatActive, isMyTurn, resources: { action: Number(actionAvailable), bonusAction: Number(bonusActionAvailable), reaction: Number(reactionAvailable) } }} />
          )}
          {tab === "skills" && <SkillsTab character={character} combatActive={combatActive} />}
          {tab === "goals" && <GoalsTab character={character} goals={goals} />}
          {tab === "ai" && <AITab character={character} />}
          {tab === "scores" && <ScoresTab character={character} />}
          {tab === "download" && <CharacterDownloads campaignId={character.campaignId} characterId={character.id} ac={ac} />}
          {tab === "info" && (
            <InfoTab character={character} onPlay={setPlayingBackstory} showBackstory={worldType === "campaign"} />
          )}
          {tab === "spells" && (
            <SpellsTab
              // Local level-up state runs ahead of the prop until the next character fetch — slots derive from classes.
              character={{ ...character, classes: currentClasses, level: currentLevel }}
              combatActive={combatActive}
              isMyTurn={isMyTurn}
              actionAvailable={actionAvailable}
              bonusActionAvailable={bonusActionAvailable}
              reactionAvailable={reactionAvailable}
              sessionActive={sessionActive}
            />
          )}
        </div>
      </div>
    </div>
  );
}
