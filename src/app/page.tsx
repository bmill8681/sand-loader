'use client'

import { useState } from 'react'
import LandingPage from '@/components/LandingPage'
import LoadingGame from '@/components/LoadingGame'
import VideoPage from '@/components/VideoPage'

type GameState = 'landing' | 'loading-game' | 'game-active' | 'video'

export default function Home() {
  const [gameState, setGameState] = useState<GameState>('landing')
  const [isVideoLoaded, setIsVideoLoaded] = useState(false)
  const [videoShouldPlay, setVideoShouldPlay] = useState(false)

  const handleBeginClick = () => {
    setGameState('loading-game')
    // Start loading the video in the background
    const iframe = document.createElement('iframe')
    iframe.style.display = 'none'
    iframe.src = 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1&mute=0'
    iframe.onload = () => {
      setIsVideoLoaded(true)
    }
    document.body.appendChild(iframe)
  }

  const handleGameFadedIn = () => {
    setGameState('game-active')
  }
  
  const handleGameCompleted = () => {
    setGameState('video')
  }
  
  const handleNiceAppeared = () => {
    setVideoShouldPlay(true)
  }

  return (
    <div className="h-screen w-screen overflow-hidden relative">
      {/* Landing page stays visible during loading-game state */}
      {(gameState === 'landing' || gameState === 'loading-game') && (
        <LandingPage onBeginClick={handleBeginClick} />
      )}
      
      {(gameState === 'loading-game' || gameState === 'game-active') && (
        <LoadingGame 
          onGameFadedIn={handleGameFadedIn}
          onGameCompleted={handleGameCompleted}
          onNiceAppeared={handleNiceAppeared}
        />
      )}
      
      {/* Preload video during game-active, show when video state */}
      {(gameState === 'game-active' || gameState === 'video') && (
        <div 
          className={`${gameState === 'game-active' ? 'opacity-0 pointer-events-none' : 'opacity-100'} transition-opacity duration-[3000ms]`}
          style={{ zIndex: gameState === 'video' ? 70 : -100 }}
        >
          <VideoPage autoplay={videoShouldPlay} />
        </div>
      )}
    </div>
  )
}
