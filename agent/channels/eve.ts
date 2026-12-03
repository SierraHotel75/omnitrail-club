import { localDev, placeholderAuth, vercelOidc } from 'eve/channels/auth';
import { eveChannel } from 'eve/channels/eve';

// Same authenticators as eve's default eve channel, except that a local
// development caller may replace tools. `eve eval` runs on localhost and needs
// that grant to use the stubs in evals/ (no external API is called).
const authenticateLocalDev = localDev();

export default eveChannel({
  auth: [
    vercelOidc(),
    async (request) => {
      const caller = await authenticateLocalDev(request);
      return caller ? { ...caller, allowToolStubs: true } : null;
    },
    placeholderAuth(),
  ],
});
