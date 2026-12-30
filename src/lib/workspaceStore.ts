import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, isFirebaseConfigured, OperationType } from './firebase';
import { createSeedWorkspace } from './seedData';
import { migrateLegacyTemplateAgent } from '../config/roleTemplates';
import { BLUEPRINT_LIMITS, generateDocId } from '../utils/workspaceLogic';
import type {
  AgentConfig,
  ChatMessage,
  CompanyTask,
  CoworkSession,
  Note,
  ScheduleEvent,
  ServerConnector,
  UserWorkspace,
  Workflow,
} from '../types';

const STORAGE_KEY = 'lemon_fruit_workspace_v2';

interface LocalSnapshot {
  profile: UserWorkspace;
  notes: Note[];
  events: ScheduleEvent[];
  agents: AgentConfig[];
  tasks: CompanyTask[];
  workflows: Workflow[];
  coworkSessions: CoworkSession[];
  chatMessages: ChatMessage[];
  connectors: ServerConnector[];
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val.length > 0) return val;
  return new Date().toISOString();
}

function loadLocalWorkspace(): LocalSnapshot {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalSnapshot>;
      const fallback = createSeedWorkspace('local_owner');
      if (parsed.profile && Array.isArray(parsed.notes) && Array.isArray(parsed.agents)) {
        return {
          profile: parsed.profile,
          notes: parsed.notes,
          events: Array.isArray(parsed.events) ? parsed.events : fallback.events,
          agents: parsed.agents.map(migrateLegacyTemplateAgent),
          tasks: Array.isArray(parsed.tasks) ? parsed.tasks : fallback.tasks,
          workflows: Array.isArray(parsed.workflows) ? parsed.workflows : fallback.workflows,
          coworkSessions: Array.isArray(parsed.coworkSessions)
            ? parsed.coworkSessions
            : fallback.coworkSessions,
          chatMessages: Array.isArray(parsed.chatMessages)
            ? parsed.chatMessages
            : fallback.chatMessages,
          connectors: Array.isArray(parsed.connectors)
            ? parsed.connectors
            : fallback.connectors,
        };
      }
    }
  } catch {
    // Fallback to deterministic seed workspace
  }
  return createSeedWorkspace('local_owner');
}

export function useWorkspaceStore() {
  const initialRef = useRef<LocalSnapshot | null>(null);
  if (!initialRef.current) {
    initialRef.current = loadLocalWorkspace();
  }

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [syncLoading, setSyncLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserWorkspace>(initialRef.current.profile);
  const [notes, setNotes] = useState<Note[]>(initialRef.current.notes);
  const [events, setEvents] = useState<ScheduleEvent[]>(initialRef.current.events);
  const [agents, setAgents] = useState<AgentConfig[]>(initialRef.current.agents);
  const [tasks, setTasks] = useState<CompanyTask[]>(initialRef.current.tasks);
  const [workflows, setWorkflows] = useState<Workflow[]>(initialRef.current.workflows);
  const [coworkSessions, setCoworkSessions] = useState<CoworkSession[]>(
    initialRef.current.coworkSessions
  );
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(initialRef.current.chatMessages);
  const [connectors, setConnectors] = useState<ServerConnector[]>(initialRef.current.connectors);

  // Persist local workspace (always persist chatMessages & connectors locally even in cloud mode,
  // since Firestore sync does not subscribe to those two collections)
  useEffect(() => {
    try {
      if (user) {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        const existing = raw ? (JSON.parse(raw) as Partial<LocalSnapshot>) : {};
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            ...existing,
            chatMessages,
            connectors,
          })
        );
        return;
      }
      const payload: LocalSnapshot = {
        profile,
        notes,
        events,
        agents,
        tasks,
        workflows,
        coworkSessions,
        chatMessages,
        connectors,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [user, profile, notes, events, agents, tasks, workflows, coworkSessions, chatMessages, connectors]);

  // Listen to Firebase Auth state
  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setAuthReady(true);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Sync with Firestore when authenticated
  useEffect(() => {
    const uid = user?.uid;
    if (!authReady || !uid) return;

    let cancelled = false;
    const unsubscribers: Array<() => void> = [];

    const bootstrapAndSubscribe = async () => {
      setSyncLoading(true);
      try {
        const userDocRef = doc(db, 'users', uid);
        const userSnap = await getDoc(userDocRef).catch((err) =>
          handleFirestoreError(err, OperationType.GET, `users/${uid}`)
        );

        if (!userSnap.exists()) {
          const seed = createSeedWorkspace(uid);
          const displayName = (user.displayName || '创始人').slice(0, 80);
          await setDoc(userDocRef, {
            ownerId: uid,
            displayName,
            companyName: seed.profile.companyName.slice(0, 80),
            companyMission: seed.profile.companyMission.slice(0, 400),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `users/${uid}`));

          // Seed compact starter records once in a single batch (<= 10 docs)
          const batch = writeBatch(db);
          for (const agent of seed.agents.slice(0, 4)) {
            batch.set(doc(db, 'users', uid, 'agents', agent.id), {
              ownerId: uid,
              name: agent.name,
              role: agent.role,
              department: agent.department,
              managerId: agent.managerId,
              avatar: agent.avatar,
              systemPrompt: agent.systemPrompt,
              skills: agent.skills.slice(0, BLUEPRINT_LIMITS.maxSkills),
              heartbeatSchedule: agent.heartbeatSchedule,
              monthlyBudget: agent.monthlyBudget,
              status: agent.status,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const note of seed.notes.slice(0, 2)) {
            batch.set(doc(db, 'users', uid, 'notes', note.id), {
              ownerId: uid,
              title: note.title,
              content: note.content,
              folder: note.folder,
              tags: note.tags.slice(0, BLUEPRINT_LIMITS.maxTags),
              pinned: note.pinned,
              sourceAgent: note.sourceAgent,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const evt of seed.events.slice(0, 2)) {
            batch.set(doc(db, 'users', uid, 'events', evt.id), {
              ownerId: uid,
              title: evt.title,
              date: evt.date,
              startTime: evt.startTime,
              endTime: evt.endTime,
              priority: evt.priority,
              category: evt.category,
              completed: evt.completed,
              notes: evt.notes,
              assignedAgentId: evt.assignedAgentId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const task of seed.tasks.slice(0, 1)) {
            batch.set(doc(db, 'users', uid, 'tasks', task.id), {
              ownerId: uid,
              title: task.title,
              description: task.description,
              assigneeAgentId: task.assigneeAgentId,
              priority: task.priority,
              status: task.status,
              deliverable: task.deliverable,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          for (const wf of seed.workflows.slice(0, 1)) {
            batch.set(doc(db, 'users', uid, 'workflows', wf.id), {
              ownerId: uid,
              name: wf.name,
              description: wf.description,
              triggerType: wf.triggerType,
              triggerSchedule: wf.triggerSchedule,
              enabled: wf.enabled,
              steps: wf.steps.slice(0, BLUEPRINT_LIMITS.maxWorkflowSteps),
              lastRunSummary: wf.lastRunSummary,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch
            .commit()
            .catch((err) => handleFirestoreError(err, OperationType.WRITE, `users/${uid}/seed`));
        }

        if (cancelled) return;

        unsubscribers.push(
          onSnapshot(
            userDocRef,
            (snap) => {
              if (!snap.exists()) return;
              const d = snap.data();
              setProfile({
                ownerId: uid,
                displayName: String(d.displayName || '创始人'),
                companyName: String(d.companyName || '星图智能工作室'),
                companyMission: String(d.companyMission || ''),
                createdAt: toIsoString(d.createdAt),
                updatedAt: toIsoString(d.updatedAt),
              });
            },
            (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`)
          )
        );

        const subList = <T,>(
          sub: string,
          mapper: (id: string, d: Record<string, unknown>) => T,
          setter: (items: T[]) => void
        ) => {
          const path = `users/${uid}/${sub}`;
          const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
          unsubscribers.push(
            onSnapshot(
              q,
              (snap) => {
                setter(snap.docs.map((docSnap) => mapper(docSnap.id, docSnap.data())));
              },
              (err) => handleFirestoreError(err, OperationType.LIST, path)
            )
          );
        };

        subList<Note>(
          'notes',
          (id, d) => ({
            id,
            ownerId: String(d.ownerId || uid),
            title: String(d.title || ''),
            content: String(d.content || ''),
            folder: String(d.folder || '默认'),
            tags: Array.isArray(d.tags) ? (d.tags as string[]) : [],
            pinned: Boolean(d.pinned),
            sourceAgent: String(d.sourceAgent || ''),
            createdAt: toIsoString(d.createdAt),
            updatedAt: toIsoString(d.updatedAt),
          }),
          setNotes
        );

        subList<ScheduleEvent>(
          'events',
          (id, d) => ({
            id,
            ownerId: String(d.ownerId || uid),
            title: String(d.title || ''),
            date: String(d.date || ''),
            startTime: String(d.startTime || '09:00'),
            endTime: String(d.endTime || '10:00'),
            priority: (d.priority as ScheduleEvent['priority']) || 'medium',
            category: String(d.category || '规划'),
            completed: Boolean(d.completed),
            notes: String(d.notes || ''),
            assignedAgentId: String(d.assignedAgentId || ''),
            createdAt: toIsoString(d.createdAt),
            updatedAt: toIsoString(d.updatedAt),
          }),
          setEvents
        );

        subList<AgentConfig>(
          'agents',
          (id, d) =>
            migrateLegacyTemplateAgent({
              id,
              ownerId: String(d.ownerId || uid),
              name: String(d.name || ''),
              role: String(d.role || ''),
              department: String(d.department || ''),
              managerId: String(d.managerId || ''),
              avatar: String(d.avatar || ''),
              systemPrompt: String(d.systemPrompt || ''),
              skills: Array.isArray(d.skills) ? (d.skills as string[]) : [],
              heartbeatSchedule: String(d.heartbeatSchedule || '每日 09:00'),
              monthlyBudget: Number(d.monthlyBudget || 0),
              status: (d.status as AgentConfig['status']) || 'active',
              ...(d.modelArchetype ? { modelArchetype: d.modelArchetype as AgentConfig['modelArchetype'] } : {}),
              ...(d.fruitSpecies ? { fruitSpecies: d.fruitSpecies as AgentConfig['fruitSpecies'] } : {}),
              ...(typeof d.accentColor === 'string' && d.accentColor ? { accentColor: d.accentColor } : {}),
              ...(d.thinkingStyle ? { thinkingStyle: d.thinkingStyle as AgentConfig['thinkingStyle'] } : {}),
              ...(d.personality ? { personality: d.personality as AgentConfig['personality'] } : {}),
              ...(typeof d.personalityNote === 'string' ? { personalityNote: d.personalityNote } : {}),
              ...(typeof d.providerId === 'string' && d.providerId ? { providerId: d.providerId } : {}),
              ...(typeof d.modelId === 'string' && d.modelId ? { modelId: d.modelId } : {}),
              ...(typeof d.temperature === 'number' ? { temperature: d.temperature } : {}),
              createdAt: toIsoString(d.createdAt),
              updatedAt: toIsoString(d.updatedAt),
            }),
          setAgents
        );

        subList<CompanyTask>(
          'tasks',
          (id, d) => ({
            id,
            ownerId: String(d.ownerId || uid),
            title: String(d.title || ''),
            description: String(d.description || ''),
            assigneeAgentId: String(d.assigneeAgentId || ''),
            priority: (d.priority as CompanyTask['priority']) || 'medium',
            status: (d.status as CompanyTask['status']) || 'backlog',
            deliverable: String(d.deliverable || ''),
            createdAt: toIsoString(d.createdAt),
            updatedAt: toIsoString(d.updatedAt),
          }),
          setTasks
        );

        subList<Workflow>(
          'workflows',
          (id, d) => ({
            id,
            ownerId: String(d.ownerId || uid),
            name: String(d.name || ''),
            description: String(d.description || ''),
            triggerType: (d.triggerType as Workflow['triggerType']) || 'manual',
            triggerSchedule: String(d.triggerSchedule || ''),
            enabled: Boolean(d.enabled),
            steps: Array.isArray(d.steps) ? (d.steps as Workflow['steps']) : [],
            lastRunSummary: String(d.lastRunSummary || ''),
            createdAt: toIsoString(d.createdAt),
            updatedAt: toIsoString(d.updatedAt),
          }),
          setWorkflows
        );

        subList<CoworkSession>(
          'coworkSessions',
          (id, d) => ({
            id,
            ownerId: String(d.ownerId || uid),
            topic: String(d.topic || ''),
            mode: (d.mode as CoworkSession['mode']) || 'relay',
            participantAgentIds: Array.isArray(d.participantAgentIds)
              ? (d.participantAgentIds as string[])
              : [],
            status: (d.status as CoworkSession['status']) || 'active',
            summary: String(d.summary || ''),
            messages: Array.isArray(d.messages) ? (d.messages as CoworkSession['messages']) : [],
            createdAt: toIsoString(d.createdAt),
            updatedAt: toIsoString(d.updatedAt),
          }),
          setCoworkSessions
        );
      } finally {
        if (!cancelled) setSyncLoading(false);
      }
    };

    void bootstrapAndSubscribe();
    return () => {
      cancelled = true;
      for (const unsub of unsubscribers) unsub();
    };
  }, [authReady, user]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    if (!isFirebaseConfigured || !auth) {
      setAuthError('未配置 firebase-applet-config.json，当前运行在本地模式。如需云端同步，请参考 README 配置 Firebase。');
      return;
    }
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Google 登录失败，请重试。';
      setAuthError(msg);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    if (!isFirebaseConfigured || !auth) return;
    try {
      await signOut(auth);
      const local = loadLocalWorkspace();
      setProfile(local.profile);
      setNotes(local.notes);
      setEvents(local.events);
      setAgents(local.agents);
      setTasks(local.tasks);
      setWorkflows(local.workflows);
      setCoworkSessions(local.coworkSessions);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '退出登录失败。';
      setAuthError(msg);
    }
  }, []);

  // --- Mutations (Local + Cloud Dual-Mode) ---
  const updateCompanyProfile = useCallback(
    async (updates: { displayName: string; companyName: string; companyMission: string }) => {
      const now = new Date().toISOString();
      const safe = {
        displayName: updates.displayName.trim().slice(0, 80) || '创始人',
        companyName: updates.companyName.trim().slice(0, 80) || '个人智能公司',
        companyMission: updates.companyMission.trim().slice(0, 400),
      };
      if (user) {
        const path = `users/${user.uid}`;
        await updateDoc(doc(db, path), { ...safe, updatedAt: serverTimestamp() }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        setProfile((prev) => ({ ...prev, ...safe, updatedAt: now }));
      }
    },
    [user]
  );

  const createNote = useCallback(
    async (draft: Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<Note> => {
      const id = generateDocId('note');
      const now = new Date().toISOString();
      const ownerId = user?.uid || 'local_owner';
      const item: Note = {
        id,
        ownerId,
        title: draft.title.trim().slice(0, BLUEPRINT_LIMITS.noteTitleMax),
        content: draft.content.slice(0, BLUEPRINT_LIMITS.noteContentMax),
        folder: draft.folder.trim().slice(0, BLUEPRINT_LIMITS.noteFolderMax) || '灵感随笔',
        tags: draft.tags.slice(0, BLUEPRINT_LIMITS.maxTags).map((t) => t.trim().slice(0, 80)).filter(Boolean),
        pinned: Boolean(draft.pinned),
        sourceAgent: draft.sourceAgent.slice(0, 80),
        createdAt: now,
        updatedAt: now,
      };
      if (user) {
        const path = `users/${user.uid}/notes/${id}`;
        await setDoc(doc(db, path), {
          ownerId: item.ownerId,
          title: item.title,
          content: item.content,
          folder: item.folder,
          tags: item.tags,
          pinned: item.pinned,
          sourceAgent: item.sourceAgent,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));
      } else {
        setNotes((prev) => [item, ...prev]);
      }
      return item;
    },
    [user]
  );

  const updateNote = useCallback(
    async (id: string, updates: Partial<Pick<Note, 'title' | 'content' | 'folder' | 'tags' | 'pinned' | 'sourceAgent'>>) => {
      const now = new Date().toISOString();
      const safe: Record<string, unknown> = {};
      if (updates.title !== undefined) safe.title = updates.title.trim().slice(0, BLUEPRINT_LIMITS.noteTitleMax);
      if (updates.content !== undefined) safe.content = updates.content.slice(0, BLUEPRINT_LIMITS.noteContentMax);
      if (updates.folder !== undefined) safe.folder = updates.folder.trim().slice(0, BLUEPRINT_LIMITS.noteFolderMax);
      if (updates.tags !== undefined) {
        safe.tags = updates.tags.slice(0, BLUEPRINT_LIMITS.maxTags).map((t) => t.trim().slice(0, 80)).filter(Boolean);
      }
      if (updates.pinned !== undefined) safe.pinned = Boolean(updates.pinned);
      if (updates.sourceAgent !== undefined) safe.sourceAgent = updates.sourceAgent.slice(0, 80);

      if (user) {
        const path = `users/${user.uid}/notes/${id}`;
        await updateDoc(doc(db, path), { ...safe, updatedAt: serverTimestamp() }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, ...safe, updatedAt: now } : n)));
      }
    },
    [user]
  );

  const deleteNote = useCallback(
    async (id: string) => {
      if (user) {
        const path = `users/${user.uid}/notes/${id}`;
        await deleteDoc(doc(db, path)).catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, path)
        );
      } else {
        setNotes((prev) => prev.filter((n) => n.id !== id));
      }
    },
    [user]
  );

  const createEvent = useCallback(
    async (draft: Omit<ScheduleEvent, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<ScheduleEvent> => {
      const id = generateDocId('evt');
      const now = new Date().toISOString();
      const ownerId = user?.uid || 'local_owner';
      const item: ScheduleEvent = {
        id,
        ownerId,
        title: draft.title.trim().slice(0, BLUEPRINT_LIMITS.eventTitleMax),
        date: draft.date,
        startTime: draft.startTime,
        endTime: draft.endTime,
        priority: draft.priority,
        category: draft.category.trim().slice(0, 40) || '规划',
        completed: Boolean(draft.completed),
        notes: draft.notes.slice(0, BLUEPRINT_LIMITS.eventNotesMax),
        assignedAgentId: draft.assignedAgentId.slice(0, 128),
        createdAt: now,
        updatedAt: now,
      };
      if (user) {
        const path = `users/${user.uid}/events/${id}`;
        await setDoc(doc(db, path), {
          ownerId: item.ownerId,
          title: item.title,
          date: item.date,
          startTime: item.startTime,
          endTime: item.endTime,
          priority: item.priority,
          category: item.category,
          completed: item.completed,
          notes: item.notes,
          assignedAgentId: item.assignedAgentId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));
      } else {
        setEvents((prev) => [...prev, item]);
      }
      return item;
    },
    [user]
  );

  const toggleEventCompleted = useCallback(
    async (id: string, completed: boolean) => {
      const now = new Date().toISOString();
      if (user) {
        const path = `users/${user.uid}/events/${id}`;
        await updateDoc(doc(db, path), { completed, updatedAt: serverTimestamp() }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        setEvents((prev) =>
          prev.map((e) => (e.id === id ? { ...e, completed, updatedAt: now } : e))
        );
      }
    },
    [user]
  );

  const deleteEvent = useCallback(
    async (id: string) => {
      if (user) {
        const path = `users/${user.uid}/events/${id}`;
        await deleteDoc(doc(db, path)).catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, path)
        );
      } else {
        setEvents((prev) => prev.filter((e) => e.id !== id));
      }
    },
    [user]
  );

  const createAgent = useCallback(
    async (draft: Omit<AgentConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<AgentConfig> => {
      const id = generateDocId('agent');
      const now = new Date().toISOString();
      const ownerId = user?.uid || 'local_owner';
      const item: AgentConfig = {
        id,
        ownerId,
        name: draft.name.trim().slice(0, BLUEPRINT_LIMITS.agentNameMax),
        role: draft.role.trim().slice(0, BLUEPRINT_LIMITS.agentRoleMax),
        department: draft.department.trim().slice(0, 60),
        managerId: draft.managerId.slice(0, 128),
        avatar: draft.avatar.slice(0, 300),
        systemPrompt: draft.systemPrompt.trim().slice(0, BLUEPRINT_LIMITS.agentPromptMax),
        skills: draft.skills.slice(0, BLUEPRINT_LIMITS.maxSkills).map((s) => s.trim().slice(0, 80)).filter(Boolean),
        heartbeatSchedule: draft.heartbeatSchedule.trim().slice(0, 80) || '每日 09:00',
        monthlyBudget: Math.min(100000, Math.max(0, Number(draft.monthlyBudget) || 0)),
        status: draft.status,
        ...(draft.modelArchetype ? { modelArchetype: draft.modelArchetype } : {}),
        ...(draft.fruitSpecies ? { fruitSpecies: draft.fruitSpecies } : {}),
        ...(draft.accentColor ? { accentColor: draft.accentColor } : {}),
        ...(draft.thinkingStyle ? { thinkingStyle: draft.thinkingStyle } : {}),
        ...(draft.personality ? { personality: draft.personality } : {}),
        ...(typeof draft.personalityNote === 'string' && draft.personalityNote ? { personalityNote: draft.personalityNote } : {}),
        ...(draft.providerId ? { providerId: draft.providerId } : {}),
        ...(draft.modelId ? { modelId: draft.modelId } : {}),
        ...(typeof draft.temperature === 'number' ? { temperature: draft.temperature } : {}),
        createdAt: now,
        updatedAt: now,
      };
      if (user) {
        const path = `users/${user.uid}/agents/${id}`;
        await setDoc(doc(db, path), {
          ownerId: item.ownerId,
          name: item.name,
          role: item.role,
          department: item.department,
          managerId: item.managerId,
          avatar: item.avatar,
          systemPrompt: item.systemPrompt,
          skills: item.skills,
          heartbeatSchedule: item.heartbeatSchedule,
          monthlyBudget: item.monthlyBudget,
          status: item.status,
          ...(item.modelArchetype ? { modelArchetype: item.modelArchetype } : {}),
          ...(item.fruitSpecies ? { fruitSpecies: item.fruitSpecies } : {}),
          ...(item.accentColor ? { accentColor: item.accentColor } : {}),
          ...(item.thinkingStyle ? { thinkingStyle: item.thinkingStyle } : {}),
          ...(item.personality ? { personality: item.personality } : {}),
          ...(item.personalityNote ? { personalityNote: item.personalityNote } : {}),
          ...(item.providerId ? { providerId: item.providerId } : {}),
          ...(item.modelId ? { modelId: item.modelId } : {}),
          ...(typeof item.temperature === 'number' ? { temperature: item.temperature } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));
      } else {
        setAgents((prev) => [...prev, item]);
      }
      return item;
    },
    [user]
  );

  const updateAgent = useCallback(
    async (id: string, updates: Partial<Omit<AgentConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>) => {
      const now = new Date().toISOString();
      const safe: Record<string, unknown> = { ...updates };
      if (typeof safe.name === 'string') safe.name = safe.name.trim().slice(0, BLUEPRINT_LIMITS.agentNameMax);
      if (typeof safe.role === 'string') safe.role = safe.role.trim().slice(0, BLUEPRINT_LIMITS.agentRoleMax);
      if (typeof safe.systemPrompt === 'string') {
        safe.systemPrompt = safe.systemPrompt.trim().slice(0, BLUEPRINT_LIMITS.agentPromptMax);
      }
      if (Array.isArray(safe.skills)) {
        safe.skills = (safe.skills as string[])
          .slice(0, BLUEPRINT_LIMITS.maxSkills)
          .map((s) => s.trim().slice(0, 80))
          .filter(Boolean);
      }

      if (user) {
        const path = `users/${user.uid}/agents/${id}`;
        await updateDoc(doc(db, path), { ...safe, updatedAt: serverTimestamp() }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        setAgents((prev) => prev.map((a) => (a.id === id ? { ...a, ...safe, updatedAt: now } : a)));
      }
    },
    [user]
  );

  const deleteAgent = useCallback(
    async (id: string) => {
      if (user) {
        const path = `users/${user.uid}/agents/${id}`;
        await deleteDoc(doc(db, path)).catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, path)
        );
      } else {
        setAgents((prev) => prev.filter((a) => a.id !== id));
      }
    },
    [user]
  );

  const createTask = useCallback(
    async (draft: Omit<CompanyTask, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<CompanyTask> => {
      const id = generateDocId('task');
      const now = new Date().toISOString();
      const ownerId = user?.uid || 'local_owner';
      const item: CompanyTask = {
        id,
        ownerId,
        title: draft.title.trim().slice(0, BLUEPRINT_LIMITS.taskTitleMax),
        description: draft.description.slice(0, BLUEPRINT_LIMITS.taskDescriptionMax),
        assigneeAgentId: draft.assigneeAgentId.slice(0, 128),
        priority: draft.priority,
        status: draft.status === 'archived' ? 'backlog' : draft.status,
        deliverable: draft.deliverable.slice(0, 20000),
        createdAt: now,
        updatedAt: now,
      };
      if (user) {
        const path = `users/${user.uid}/tasks/${id}`;
        await setDoc(doc(db, path), {
          ownerId: item.ownerId,
          title: item.title,
          description: item.description,
          assigneeAgentId: item.assigneeAgentId,
          priority: item.priority,
          status: item.status,
          deliverable: item.deliverable,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));
      } else {
        setTasks((prev) => [item, ...prev]);
      }
      return item;
    },
    [user]
  );

  const updateTask = useCallback(
    async (id: string, updates: Partial<Pick<CompanyTask, 'title' | 'description' | 'assigneeAgentId' | 'priority' | 'status' | 'deliverable'>>) => {
      const now = new Date().toISOString();
      const safe: Record<string, unknown> = { ...updates };
      if (typeof safe.deliverable === 'string') {
        safe.deliverable = safe.deliverable.slice(0, 20000);
      }
      if (user) {
        const path = `users/${user.uid}/tasks/${id}`;
        await updateDoc(doc(db, path), { ...safe, updatedAt: serverTimestamp() }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === id && t.status !== 'archived' ? { ...t, ...safe, updatedAt: now } : t
          )
        );
      }
    },
    [user]
  );

  const deleteTask = useCallback(
    async (id: string) => {
      if (user) {
        const path = `users/${user.uid}/tasks/${id}`;
        await deleteDoc(doc(db, path)).catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, path)
        );
      } else {
        setTasks((prev) => prev.filter((t) => t.id !== id));
      }
    },
    [user]
  );

  const createWorkflow = useCallback(
    async (draft: Omit<Workflow, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<Workflow> => {
      const id = generateDocId('wf');
      const now = new Date().toISOString();
      const ownerId = user?.uid || 'local_owner';
      const item: Workflow = {
        id,
        ownerId,
        name: draft.name.trim().slice(0, BLUEPRINT_LIMITS.workflowNameMax),
        description: draft.description.slice(0, 1000),
        triggerType: draft.triggerType,
        triggerSchedule: draft.triggerSchedule.slice(0, 80),
        enabled: Boolean(draft.enabled),
        steps: draft.steps.slice(0, BLUEPRINT_LIMITS.maxWorkflowSteps),
        lastRunSummary: draft.lastRunSummary.slice(0, 20000),
        createdAt: now,
        updatedAt: now,
      };
      if (user) {
        const path = `users/${user.uid}/workflows/${id}`;
        await setDoc(doc(db, path), {
          ownerId: item.ownerId,
          name: item.name,
          description: item.description,
          triggerType: item.triggerType,
          triggerSchedule: item.triggerSchedule,
          enabled: item.enabled,
          steps: item.steps,
          lastRunSummary: item.lastRunSummary,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));
      } else {
        setWorkflows((prev) => [item, ...prev]);
      }
      return item;
    },
    [user]
  );

  const updateWorkflow = useCallback(
    async (id: string, updates: Partial<Pick<Workflow, 'name' | 'description' | 'triggerType' | 'triggerSchedule' | 'enabled' | 'steps' | 'lastRunSummary'>>) => {
      const now = new Date().toISOString();
      const safe: Record<string, unknown> = { ...updates };
      if (typeof safe.lastRunSummary === 'string') {
        safe.lastRunSummary = safe.lastRunSummary.slice(0, 20000);
      }
      if (user) {
        const path = `users/${user.uid}/workflows/${id}`;
        await updateDoc(doc(db, path), { ...safe, updatedAt: serverTimestamp() }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        setWorkflows((prev) =>
          prev.map((w) => (w.id === id ? { ...w, ...safe, updatedAt: now } : w))
        );
      }
    },
    [user]
  );

  const deleteWorkflow = useCallback(
    async (id: string) => {
      if (user) {
        const path = `users/${user.uid}/workflows/${id}`;
        await deleteDoc(doc(db, path)).catch((err) =>
          handleFirestoreError(err, OperationType.DELETE, path)
        );
      } else {
        setWorkflows((prev) => prev.filter((w) => w.id !== id));
      }
    },
    [user]
  );

  const createCoworkSession = useCallback(
    async (draft: Omit<CoworkSession, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<CoworkSession> => {
      const id = generateDocId('cw');
      const now = new Date().toISOString();
      const ownerId = user?.uid || 'local_owner';
      const item: CoworkSession = {
        id,
        ownerId,
        topic: draft.topic.trim().slice(0, 200),
        mode: draft.mode,
        participantAgentIds: draft.participantAgentIds.slice(0, BLUEPRINT_LIMITS.maxCoworkParticipants),
        status: 'active',
        summary: draft.summary.slice(0, 20000),
        messages: draft.messages.slice(-BLUEPRINT_LIMITS.maxCoworkMessages),
        createdAt: now,
        updatedAt: now,
      };
      if (user) {
        const path = `users/${user.uid}/coworkSessions/${id}`;
        await setDoc(doc(db, path), {
          ownerId: item.ownerId,
          topic: item.topic,
          mode: item.mode,
          participantAgentIds: item.participantAgentIds,
          status: item.status,
          summary: item.summary,
          messages: item.messages,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));
      } else {
        setCoworkSessions((prev) => [item, ...prev]);
      }
      return item;
    },
    [user]
  );

  const updateCoworkSession = useCallback(
    async (id: string, updates: Partial<Pick<CoworkSession, 'topic' | 'mode' | 'participantAgentIds' | 'status' | 'summary' | 'messages'>>) => {
      const now = new Date().toISOString();
      const safe: Record<string, unknown> = { ...updates };
      if (Array.isArray(safe.messages)) {
        safe.messages = (safe.messages as CoworkSession['messages']).slice(-BLUEPRINT_LIMITS.maxCoworkMessages);
      }
      if (typeof safe.summary === 'string') {
        safe.summary = safe.summary.slice(0, 20000);
      }
      if (user) {
        const path = `users/${user.uid}/coworkSessions/${id}`;
        await updateDoc(doc(db, path), { ...safe, updatedAt: serverTimestamp() }).catch((err) =>
          handleFirestoreError(err, OperationType.UPDATE, path)
        );
      } else {
        setCoworkSessions((prev) =>
          prev.map((s) =>
            s.id === id && s.status !== 'archived' ? { ...s, ...safe, updatedAt: now } : s
          )
        );
      }
    },
    [user]
  );

  const appendChatMessage = useCallback((msg: Omit<ChatMessage, 'id' | 'timestamp'>) => {
    const entry: ChatMessage = {
      id: generateDocId('msg'),
      role: msg.role,
      content: msg.content,
      timestamp: new Date().toISOString(),
    };
    setChatMessages((prev) => [...prev.slice(-40), entry]);
    return entry;
  }, []);

  const createConnector = useCallback(
    (draft: Omit<ServerConnector, 'id' | 'lastStatus' | 'lastLatencyMs' | 'updatedAt'>) => {
      const item: ServerConnector = {
        id: generateDocId('conn'),
        name: draft.name.trim().slice(0, 80),
        protocol: draft.protocol,
        endpointUrl: draft.endpointUrl.trim().slice(0, 300),
        description: draft.description.trim().slice(0, 300),
        boundAgentId: draft.boundAgentId,
        enabled: Boolean(draft.enabled),
        lastStatus: '待检测',
        lastLatencyMs: null,
        updatedAt: new Date().toISOString(),
      };
      setConnectors((prev) => [item, ...prev]);
      return item;
    },
    []
  );

  const updateConnector = useCallback(
    (id: string, updates: Partial<Omit<ServerConnector, 'id'>>) => {
      setConnectors((prev) =>
        prev.map((c) =>
          c.id === id ? { ...c, ...updates, updatedAt: new Date().toISOString() } : c
        )
      );
    },
    []
  );

  const deleteConnector = useCallback((id: string) => {
    setConnectors((prev) => prev.filter((c) => c.id !== id));
  }, []);

  return {
    user,
    authReady,
    syncLoading,
    authError,
    signInWithGoogle,
    signOutUser,
    profile,
    notes,
    events,
    agents,
    tasks,
    workflows,
    coworkSessions,
    chatMessages,
    connectors,
    updateCompanyProfile,
    createNote,
    updateNote,
    deleteNote,
    createEvent,
    toggleEventCompleted,
    deleteEvent,
    createAgent,
    updateAgent,
    deleteAgent,
    createTask,
    updateTask,
    deleteTask,
    createWorkflow,
    updateWorkflow,
    deleteWorkflow,
    createCoworkSession,
    updateCoworkSession,
    appendChatMessage,
    createConnector,
    updateConnector,
    deleteConnector,
  };
}
