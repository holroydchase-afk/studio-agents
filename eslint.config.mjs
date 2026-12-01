// This repo lints itself with the studio config it ships.
import studio from './templates/lint/eslint.config.mjs';

// apps/front-door is its own package with its own TypeScript setup; its job (front-door.yml) type-checks it.
export default [{ ignores: ['apps/front-door/**'] }, ...(Array.isArray(studio) ? studio : [studio])];
