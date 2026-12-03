/** Something a GM request can't do, and why — sent back to the GM's seat as `gm:refused` (socketHandlers/gm.ts).
 * Any other error a request throws is a bug: logged, and the GM is only told it failed. */
export class GmRefusal extends Error {
  override name = 'GmRefusal';
}
