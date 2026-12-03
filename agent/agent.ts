import { defineAgent } from 'eve';

export default defineAgent({
  // WhatsApp users must not reach bash, file writes or web fetch; only the club tools in agent/tools/.
  defaultTools: false,
  model: 'inclusionai/ling-3.0-flash',
});
