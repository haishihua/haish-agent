import React from 'react';
import { Bot } from 'lucide-react';

export function ChildToken({ id, name }) {
  return <span className="chat-skill-token" data-child-token={id}>
    <Bot className="chat-skill-menu-icon" size={15} strokeWidth={1.5} aria-hidden="true" />
    <span>{name || 'SubAgent'}</span>
  </span>;
}
