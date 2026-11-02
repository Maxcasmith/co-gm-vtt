import express, { Router } from 'express';
import fs from 'fs/promises';
import path from 'path';

// Add-on art lives outside storage/ (packages/addons/calendar-themes/<theme>/{manifest.json,01.jpg..12.jpg}) — see its README.
const THEMES_DIR = path.resolve(import.meta.dirname, '../../../addons/calendar-themes');

export const calendarThemesRouter = Router();

// [{ theme, name }] for every folder with a readable manifest.
calendarThemesRouter.get('/', async (_req, res) => {
  const dirs = await fs.readdir(THEMES_DIR, { withFileTypes: true }).catch(() => []);
  const themes = await Promise.all(dirs.filter(d => d.isDirectory()).map(async d => {
    try {
      const m = JSON.parse(await fs.readFile(path.join(THEMES_DIR, d.name, 'manifest.json'), 'utf8')) as { name?: string };
      return { theme: d.name, name: m.name ?? d.name };
    } catch { return null; }
  }));
  res.json(themes.filter(Boolean));
});

// express.static refuses path traversal.
calendarThemesRouter.use(express.static(THEMES_DIR, { index: false, fallthrough: false }));
