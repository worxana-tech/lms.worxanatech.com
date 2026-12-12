import { courseLength } from '../app/course-length.js'

// The line under the course title: level, hours, score and grade, as saved when the certificate was issued.
export function certificateDetails({ level, hours, score, grade }) {
  return [
    level && `${level[0].toUpperCase()}${level.slice(1)} level`,
    Number(hours) > 0 && `${courseLength(Math.round(Number(hours) * 60))} of learning`,
    score !== null && score !== undefined && `Score ${Math.round(Number(score) * 10) / 10}%`,
    grade && `Grade: ${grade}`,
  ].filter(Boolean).join(' · ')
}
