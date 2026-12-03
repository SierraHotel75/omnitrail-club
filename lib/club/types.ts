// Shared types for the OmniTrail Club agent.
export type GroupId = 'easy' | 'intermediate' | 'fast';

export type LatLon = { lat: number; lon: number };

// Error carrying a stable code; the message is already user-facing French.
export class ClubError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ClubError';
  }
}
