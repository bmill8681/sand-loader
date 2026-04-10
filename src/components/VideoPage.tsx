import { useEffect, useRef } from 'react'
import styles from './VideoPage.module.scss'

interface VideoPageProps {
  autoplay?: boolean
}

export default function VideoPage({ autoplay = true }: VideoPageProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    if (autoplay) {
      // Unmute the video after a short delay to allow it to start playing
      const timer = setTimeout(() => {
        if (iframeRef.current) {
          // Send unmute command to YouTube iframe
          iframeRef.current.contentWindow?.postMessage(
            '{"event":"command","func":"unMute","args":""}',
            'https://www.youtube.com'
          )
        }
      }, 500) // Small delay to ensure video has started

      return () => clearTimeout(timer)
    }
  }, [autoplay])

  return (
    <div className={styles.container}>
      <iframe
        ref={iframeRef}
        src={`https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=${autoplay ? 1 : 0}&mute=1&controls=1&rel=0&enablejsapi=1&origin=${typeof window !== 'undefined' ? window.location.origin : ''}`}
        className={styles.iframe}
        allow="autoplay; fullscreen; encrypted-media"
        allowFullScreen
        title="Video Player"
      />
    </div>
  )
}