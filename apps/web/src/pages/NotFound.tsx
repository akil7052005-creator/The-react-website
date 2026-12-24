import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState } from '../components/ui'

function NotFound({ back = 'Back to dashboard' }: { back?: string }) {
  // Any address the site does not know still answers 200 (it is one page that draws itself): tell search engines not to list it.
  useEffect(() => {
    const tag = document.createElement('meta')
    tag.name = 'robots'
    tag.content = 'noindex'
    document.head.appendChild(tag)
    return () => tag.remove()
  }, [])
  return (
    <div className="center-page">
      <div className="card">
        <EmptyState
          icon="signpost-split"
          title="Page not found"
          text="The page you're looking for doesn't exist or has moved."
          action={<Link to="/" className="btn btn-primary">{back}</Link>}
        />
      </div>
    </div>
  )
}

export default NotFound
