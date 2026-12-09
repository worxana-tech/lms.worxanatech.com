import './styles.css'

export const metadata = {
  title: 'Course catalogue | Worxana Technologies',
  description: 'Explore ServiceNow training courses from Worxana Technologies.',
}

export default function Layout({ children }) {
  return <html lang="en"><body>{children}</body></html>
}
