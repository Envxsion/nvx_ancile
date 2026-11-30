/**
 * ------------------------------------------------------------------
 *  Title    |  Service names
 *  Ref      |  ops/HealthScreen.tsx · PX1 (the start, lit service by service)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What each service is called and does, in one place:
 *           |  the Health screen and the start-up lights say the same
 *           |  words.
 *  How      |  Keyed by the service id Core's health probe reports.
 *           |  An id not listed is shown by its id.
 * ------------------------------------------------------------------
 */

export const SERVICE_NAME: Record<string, { title: string; role: string }> = {
  postgres: { title: 'Database', role: 'Threads, sources, memory index and every record' },
  knowledge: { title: 'Knowledge', role: 'Reads sources and finds passages for answers' },
  controller: { title: 'Controller', role: 'Starts, stops and watches your GPU nodes' },
  agent: { title: 'The lab', role: 'Runs coding and file work in your workspace' },
  disk: { title: 'Disk space', role: 'Room for sources, models and logs' },
};
