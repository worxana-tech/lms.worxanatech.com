// Levels are stored in small letters. Visitors always read them with a capital.
export const courseLevels = ['beginner', 'intermediate', 'advanced']

export function levelName(level) {
  return level ? level[0].toUpperCase() + level.slice(1) : null
}
