'use client';

import { useState } from 'react';
import RPSGame from '@/components/RPSGame';
import ObjectDetection from '@/components/ObjectDetection';
import HandPose from '@/components/HandPose';

const tabs = [
  { id: 'rps', label: '🎮 가위바위보', title: '가위바위보' },
  { id: 'move', label: '📦 물건 이동', title: '물건 이동' },
  { id: 'hand', label: '✋ 핸드포즈', title: '핸드포즈' },
];

export default function Home() {
  const [activeTab, setActiveTab] = useState('rps');

  return (
    <main style={{
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'flex-start',
      alignItems: 'center',
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #F3F0FF 0%, #F0F7FF 50%, #FFFDF0 100%)',
      padding: '4rem 2rem'
    }}>
      {/* Header */}
      <div style={{
        background: 'rgba(255, 255, 255, 0.4)',
        padding: '2.5rem 4rem',
        borderRadius: '40px',
        boxShadow: '0 10px 40px rgba(0, 0, 0, 0.05)',
        border: '1px solid rgba(255, 255, 255, 0.8)',
        backdropFilter: 'blur(10px)',
        textAlign: 'center',
        marginBottom: '4rem'
      }}>
        <h1 style={{
          fontSize: '3.5rem',
          margin: '0',
          color: '#FF1493',
          fontWeight: '900',
          letterSpacing: '-2px'
        }}>
          🎮 AI 체험관
        </h1>
        <p style={{
          fontSize: '1.2rem',
          color: '#FF69B4',
          fontWeight: '600',
          marginTop: '0.5rem',
          letterSpacing: '1px'
        }}>
          Realize Academy · 3주차
        </p>
      </div>

      {/* Navigation Tab */}
      <div className="tab-container">
        <div className="tab-list">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={`tab-item ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </div>
          ))}
        </div>

        {/* Dynamic Content */}
        <div className="tab-content fade-in" key={activeTab}>
          {activeTab === 'rps' && <RPSGame />}
          {activeTab === 'move' && <ObjectDetection />}
          {activeTab === 'hand' && <HandPose />}
        </div>
      </div>
    </main>
  );
}
