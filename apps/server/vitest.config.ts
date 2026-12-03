import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.js';

export default mergeConfig(shared, { test: { hookTimeout: 120_000, testTimeout: 60_000 } });
