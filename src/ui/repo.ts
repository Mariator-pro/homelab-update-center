// The public repo on GitHub: license, source and the setup guide the assistant links to.
export const REPO = 'https://github.com/Mariator-pro/homelab-update-center';

// the section of docs/setup-guide.md for each step of the assistant, in the order of setup.steps
const GUIDE_SECTIONS = ['before-you-start', 'app-key', 'systems', 'set-up-and-check', 'whats-up-docker', 'done'];

export const setupGuide = (step: number) => `${REPO}/blob/main/docs/setup-guide.md#${GUIDE_SECTIONS[step] ?? ''}`;
