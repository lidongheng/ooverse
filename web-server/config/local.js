import { fileURLToPath } from 'node:url';
import { projects, settings } from './projects.js';

export default {
  ...settings,
  logDirectory: fileURLToPath(new URL('../logs/', import.meta.url)),
  projects: projects.map((project) => ({
    ...project,
    prefix: `/ooverse/${project.name}/`,
    directory: fileURLToPath(new URL(`../../${project.name}/dist/${project.name}/`, import.meta.url))
  }))
};
