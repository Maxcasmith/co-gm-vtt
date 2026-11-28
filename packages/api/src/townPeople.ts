// The world's people as the party would know them before meeting them: name → what they are ("the warden"), from
// each NPC's occupation. The opening narration and the storyboards both use it to keep names out of what players hear.
import { listEntitySlugs, readEntity } from './storage.ts';

export async function townPeople(campaignId: string): Promise<Array<{ name: string; as: string }>> {
  return (await Promise.all((await listEntitySlugs(campaignId, 'npc')).map(async slug => {
    const profile = await readEntity(campaignId, 'npc', slug, ['profile']);
    const name = profile?.match(/^#\s+(.+)$/m)?.[1]?.trim();
    const what = profile?.match(/\*\*Occupation:\*\*\s*([^|\n]+)/)?.[1]?.trim().toLowerCase();
    return name ? [{ name, as: what ? `the ${what.replace(/^(the|a|an)\s+/, '')}` : 'someone' }] : [];
  }))).flat();
}
