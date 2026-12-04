import { mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.js';

// Testcontainers start-up under parallel load can exceed the 10 s default hook timeout.
export default mergeConfig(shared, { test: { hookTimeout: 120_000 } });
