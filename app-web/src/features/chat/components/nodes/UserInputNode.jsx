import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../../shared/lib/locale.js';
import React from 'react';
import { UserMessageBody } from '../UserMessageBody.jsx';
import { ChatImageThumb } from '../ChatImageThumb.jsx';
import { QuoteBlock } from '../../../../shared/ui/agent-elements/Quote.jsx';
import { Markdown } from '../../../../shared/ui/Markdown.jsx';

export function ChatTimelineUserInputNode({ item, onPreviewImage }) {
  useRemainingUiLocale();
  const text = String(item.text || '').trim();
  const images = Array.isArray(item.images) ? item.images : [];
  const annotations = item.annotations || [];
  if (!text && images.length === 0 && annotations.length === 0) return null;
  // 纠偏/打断指令与用户自己发出的消息完全一样：气泡外观直接与
  // .chat-message-row.user .message-speech-body 共用同一套 CSS 声明，正文也用同一个
  // .chat-bubble-text + Markdown hardBreaks 渲染（换行照原样保留）。不加任何特殊
  // 标签（You / Queued instruction）或虚线边框。
  return (
    <div className="chat-timeline-user-input">
      <div className="chat-timeline-user-input-bubble">
        {images.length > 0 ? (
          <div className="chat-message-images chat-timeline-user-input-images" aria-label={remainingUiText("Attached images")}>
            {images.map((image, index) => (
              <div key={image.image_id || image.path || index} className="chat-message-image">
                <ChatImageThumb image={image} onPreview={onPreviewImage} />
              </div>
            ))}
          </div>
        ) : null}
        {annotations.map((annotation, index) => <QuoteBlock key={annotation.id} item={annotation} index={index + 1} />)}
        {text ? (
          <UserMessageBody key={item.id}>
            <Markdown source={text} hardBreaks />
          </UserMessageBody>
        ) : null}
      </div>
    </div>
  );
}
