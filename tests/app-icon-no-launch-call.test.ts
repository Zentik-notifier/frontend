import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

// The OS persists the active icon; re-applying it at launch only risks resetting it.
describe('app icon at launch', () => {
  it('the app context makes no icon call', () => {
    const src = readFileSync(join(process.cwd(), 'contexts/AppContext.tsx'), 'utf8');
    assert.doesNotMatch(src, /app-icon-service|applyStoredAppIcon|setAppIcon/);
  });

  it('the icon service exposes no launch-time re-apply', () => {
    const src = readFileSync(join(process.cwd(), 'services/app-icon-service.ts'), 'utf8');
    assert.doesNotMatch(src, /applyStoredAppIcon/);
  });
});
