/**
 * Rows for tests: the registry's own rows, drawn by the screen's own component, so a test
 * changes a setting the way a person does and reads what the row says.
 */
import { entryById } from '@nvx/contracts/settings-registry';
import { SettingRow } from '../src/routes/settings/SettingRow';

export function Rows({
  ids,
  away = false,
  privateOpen = false,
}: {
  ids: string[];
  away?: boolean;
  privateOpen?: boolean;
}) {
  return (
    <div className="st-rows">
      {ids.map((id) => {
        const entry = entryById(id);
        if (!entry) throw new Error(`No setting called ${id}`);
        return <SettingRow key={id} entry={entry} away={away} privateOpen={privateOpen} />;
      })}
    </div>
  );
}
