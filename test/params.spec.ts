import { describe, expect, it } from 'vitest';
import { flattenParams } from '../src/moodle/params.js';

describe('flattenParams', () => {
  it('encodes arrays and nested objects PHP-style', () => {
    expect(
      flattenParams({ courseids: [1, 2], options: [{ name: 'a', value: true }], x: undefined }),
    ).toEqual([
      ['courseids[0]', '1'],
      ['courseids[1]', '2'],
      ['options[0][name]', 'a'],
      ['options[0][value]', '1'],
    ]);
  });
});
