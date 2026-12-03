import { useState } from "react";
import { Button } from "../ds/button";
import {
  ChatActionCard, ChatActionHead, ChatActionMeta, ChatAttachmentImage, ChatAttachmentList, ChatAttachmentName, ChatAttachmentTile,
  ChatAuthor, ChatBody, ChatBubble, ChatCompaction, ChatComposerArea, ChatComposerBar, ChatComposerForm, ChatComposerInput,
  ChatConfirmation, ChatContextBar, ChatContextChip, ChatDelegation, ChatFootnote, ChatFormCard, ChatQuestion,
  ChatHistory, ChatLink, ChatLinkList, ChatMenuStatus, ChatMenuItem, ChatMessage, ChatMeta, ChatPane, ChatProject, ChatReads,
  ChatRegion, ChatSendButton, ChatSpeaker, ChatSuggestion, ChatSuggestions, ChatThinking, ChatThread, ChatTitle, ChatTool,
  ChatToolbar, ChatTriggerMenu, ChatWelcome,
} from "../ds/chat";
import { Badge } from "../ds/feedback";
import { Avatar } from "../ds/data";
import { Checkbox, RadioGroup } from "../ds/choice";
import { BookIcon, BoxIcon, ClipIcon, CompactIcon, FolderIcon, SparkIcon, TrashIcon } from "../ds/icons";
import { IconButton } from "../ds/button";
import { Example, Section } from "./foundations";
import g from "./gallery.module.css";

const suggestions = [
  { text: "Create a new project", icon: <FolderIcon size="md" /> },
  { text: "Create a new node", icon: <BoxIcon size="md" /> },
  { text: "Create a new workflow", icon: <BookIcon size="md" /> },
];

export function Chat() {
  const [message, setMessage] = useState("Check the failing tests");
  const [selected, setSelected] = useState(0);
  return (
    <Section title="Chat" note="The conversation panel, its bubbles, its composer and the cards the agents put under their replies. The panel keeps its own layout; the text, colours and spacing come from these components.">
      <div className={g.wide}>
        <Example caption="Messages: user bubble, Assistant reply, spoken message, forwarded order and streaming reply">
          <ChatRegion label="Chat preview">
            <ChatPane>
              <ChatToolbar>
                <ChatTitle>Assistant</ChatTitle>
                <Badge tone="accent" dot pulse>Running</Badge>
              </ChatToolbar>
              <ChatHistory>
                <ChatThread>
                  <ChatMessage side="end"><ChatBody align="end"><ChatBubble>What ran?</ChatBubble></ChatBody></ChatMessage>
                  <ChatMessage>
                    <ChatBody>
                      <ChatBubble>
                        <p>The tests passed. <strong>Typecheck</strong> and <code>pnpm test</code> are green.</p>
                      </ChatBubble>
                      <ChatReads>job status, job output</ChatReads>
                    </ChatBody>
                  </ChatMessage>
                  <ChatMessage tint="var(--hue-amber)">
                    <ChatBody>
                      <ChatMeta><ChatSpeaker>Aura</ChatSpeaker><ChatProject>Shop</ChatProject></ChatMeta>
                      <ChatBubble>I added the login job and it is running now.</ChatBubble>
                    </ChatBody>
                  </ChatMessage>
                  <ChatMessage tint="var(--accent)" forwarded>
                    <ChatBody>
                      <ChatMeta><ChatAuthor>Assistant</ChatAuthor></ChatMeta>
                      <ChatBubble>Add a job to Shop to fix the login</ChatBubble>
                    </ChatBody>
                  </ChatMessage>
                  <ChatMessage>
                    <ChatBody>
                      <ChatBubble streaming>Reviewing the tickets…</ChatBubble>
                      <ChatThinking label="The Assistant is working on a reply" />
                    </ChatBody>
                  </ChatMessage>
                </ChatThread>
              </ChatHistory>
            </ChatPane>
          </ChatRegion>
        </Example>
      </div>
      <Example caption="Welcome and suggestions">
        <ChatWelcome avatar={<Avatar>A</Avatar>} text="What would you like to work on?"
          suggestions={<ChatSuggestions>{suggestions.map(({ text, icon }) => <ChatSuggestion key={text} icon={icon} onClick={() => undefined}>{text}</ChatSuggestion>)}</ChatSuggestions>} />
      </Example>
      <Example caption="Composer with a context chip and a selected file">
        <ChatComposerArea>
          <ChatContextBar>
            <ChatContextChip title="Project: Shop" scope="Project" label="Shop" removeLabel="Remove context" onRemove={() => undefined} />
          </ChatContextBar>
          <ChatComposerForm onSubmit={(event) => event.preventDefault()}>
            <ChatAttachmentList label="Selected files">
              <ChatAttachmentTile removeLabel="Remove notes.txt" onRemove={() => undefined}>
                <ChatAttachmentName>notes.txt</ChatAttachmentName>
              </ChatAttachmentTile>
              <ChatAttachmentTile removeLabel="Remove screenshot.png" onRemove={() => undefined}>
                <ChatAttachmentImage src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='128' height='128'%3E%3Crect width='128' height='128' fill='%230062cc'/%3E%3C/svg%3E" alt="screenshot.png" />
              </ChatAttachmentTile>
            </ChatAttachmentList>
            <ChatComposerInput aria-label="Message" rows={1} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Ask the Assistant…" />
            <ChatComposerBar>
              <IconButton label="Attach files" icon={<ClipIcon />} />
              <IconButton label="Compact conversation" icon={<CompactIcon />} />
              <IconButton label="Clear conversation" icon={<TrashIcon />} />
              <ChatSendButton busy={false} disabled={message.trim() === ""} />
            </ChatComposerBar>
          </ChatComposerForm>
          <ChatFootnote>notes.txt is attached and ready to send.</ChatFootnote>
        </ChatComposerArea>
      </Example>
      <Example caption="Command menu above the composer">
        <ChatTriggerMenu label="Chat commands" status={<ChatMenuStatus role="status">Searching…</ChatMenuStatus>}>
          {[{ label: "/compact", detail: "Compact the conversation" }, { label: "/clear", detail: "Clear the conversation" }].map((item, index) => (
            <ChatMenuItem key={item.label} id={`chat-showcase-${index}`} selected={index === selected} label={item.label} detail={item.detail}
              onSelect={() => setSelected(index)} />
          ))}
        </ChatTriggerMenu>
      </Example>
      <Example caption="Action card, order card and reads">
        <ChatActionCard>
          <ChatActionHead><SparkIcon /><ChatTool>create job</ChatTool><ChatActionMeta>Shop</ChatActionMeta></ChatActionHead>
          <ChatLinkList><ChatLink><a href="#job">Job 01JQ7</a></ChatLink></ChatLinkList>
        </ChatActionCard>
        <ChatDelegation><strong>Order sent to Aura</strong><ChatActionMeta>Shop · <a href="#chat">Open Aura's chat</a></ChatActionMeta></ChatDelegation>
        <ChatActionCard>
          <ChatActionHead><SparkIcon /><strong>Questions</strong><ChatActionMeta>Answered</ChatActionMeta></ChatActionHead>
          <ChatQuestion label="Which branch?"><ChatActionMeta>main</ChatActionMeta></ChatQuestion>
        </ChatActionCard>
      </Example>
      <Example caption="Question form">
        <ChatFormCard label="Questions" onSubmit={(event) => event.preventDefault()}>
          <ChatActionHead><SparkIcon /><strong>Before I start</strong></ChatActionHead>
          <ChatQuestion label="Which branch?">
            <RadioGroup label="Which branch?" value="main" options={[{ value: "main", label: "main" }, { value: "dev", label: "dev" }]} />
          </ChatQuestion>
          <ChatQuestion label="Include the tests?"><Checkbox label="Include the tests" defaultChecked /></ChatQuestion>
          <Button type="submit" variant="primary" size="sm">Send</Button>
        </ChatFormCard>
      </Example>
      <Example caption="Confirmation">
        <ChatConfirmation title="Create project" rows={[{ label: "Name", value: "space-game" }, { label: "Base branch", value: "main" }]}
          status="Awaiting confirmation" pending disabled={false} busy={false} error={null} onDecision={() => undefined} />
      </Example>
      <Example caption="Compaction">
        <ChatCompaction pending>Compacting the conversation…</ChatCompaction>
      </Example>
    </Section>
  );
}
