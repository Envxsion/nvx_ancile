/**
 * ------------------------------------------------------------------
 *  Title    |  Could this be a tool's question?
 *  Ref      |  K2a · K2a §3 (tools in a lazy chunk)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Decide cheaply, in the bar's own chunk, whether to load
 *           |  the tools chunk for this query at all.
 *  How      |  A digit, a colour, or one of the tools' lead words.
 *           |  A wrong yes only costs a chunk load once; a wrong no
 *           |  means a tool does not answer, so it leans to yes.
 * ------------------------------------------------------------------
 */

const LEAD =
  /^(=|regex|regexp|re |json|base64|b64|decode|to base64|from base64|sha|md5|timer|set a timer|remind|stop timer|cancel timer|timers|time in|what time|the time|now in|current time|days|weeks|how many days|what day|when is|next |last |this |christmas|new year|contrast|colou?r|rgb|#[0-9a-f]{3}|\[|\{|pi\b|sqrt|cost of|price of|how much|will |does |can |half an hour|an hour|in \d)/i;

export function mightBeTool(query: string): boolean {
  const q = query.trim();
  if (!q) return false;
  return /\d/.test(q) || LEAD.test(q);
}
