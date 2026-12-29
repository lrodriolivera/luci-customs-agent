/**
 * El texto de los mensajes se guarda cifrado y la aplicacion lo sigue leyendo
 * en claro. Lo guardado se comprueba con el driver, sin pasar por Mongoose.
 */
process.env.PII_ENCRYPTION_KEY = 'clave-de-prueba-con-mas-de-treinta-y-dos-caracteres';

const mongoose = require('mongoose');
const { usarBaseDeDatosEnMemoria } = require('../helpers/memoryDb');
const { InspectorCommunication, ChatMessage } = require('../../src/models');
const { cifrarMensajes } = require('../../src/scripts/cifrarMensajes');

usarBaseDeDatosEnMemoria();

const tenantId = new mongoose.Types.ObjectId();
const enBruto = (Modelo, id) => Modelo.collection.findOne({ _id: id });
const nuevoChat = (content = 'Precio pactado: 100 €') => ChatMessage.create({
  tenantId, expedition: new mongoose.Types.ObjectId(), sender: 'client', content
});
const nuevaComunicacion = () => InspectorCommunication.create({
  tenantId, communicationType: 'allegation', category: 'appeal', subject: 'Alegación',
  authority: { type: 'AEAT', name: 'Aduana' },
  messages: [{ direction: 'outgoing', messageType: 'initial', content: 'Primero' }]
});

describe('ChatMessage', () => {
  test('guarda el texto cifrado y deja el documento en claro', async () => {
    const msg = await nuevoChat();
    expect((await enBruto(ChatMessage, msg._id)).content).toMatch(/^v1:/);
    expect(msg.content).toBe('Precio pactado: 100 €');
    expect(msg.isModified()).toBe(false);
  });

  test('se lee en claro con find, findOne, lean y getConversation', async () => {
    const msg = await nuevoChat();
    const claro = 'Precio pactado: 100 €';
    expect((await ChatMessage.findById(msg._id)).content).toBe(claro);
    expect((await ChatMessage.findById(msg._id).lean()).content).toBe(claro);
    expect((await ChatMessage.find({ tenantId, _id: msg._id }))[0].content).toBe(claro);
    expect((await ChatMessage.getConversation(msg.expedition))[0].content).toBe(claro);
  });

  test('volver a guardar no cifra dos veces ni pierde el texto', async () => {
    const msg = await nuevoChat();
    const leido = await ChatMessage.findById(msg._id);
    leido.isRead = true;
    await leido.save();
    leido.content = 'Corregido';
    await leido.save();
    expect((await enBruto(ChatMessage, msg._id)).content).toMatch(/^v1:/);
    expect((await ChatMessage.findById(msg._id)).content).toBe('Corregido');
  });

  test('el limite de 10.000 caracteres se aplica al texto en claro', async () => {
    const msg = await nuevoChat('a'.repeat(10000));
    expect((await ChatMessage.findById(msg._id)).content).toHaveLength(10000);
    await expect(nuevoChat('a'.repeat(10001))).rejects.toThrow(/content/);
  });

  test('un mensaje antiguo sin cifrar se sigue leyendo', async () => {
    const msg = await nuevoChat();
    await ChatMessage.collection.updateOne({ _id: msg._id }, { $set: { content: 'Antiguo' } });
    expect((await ChatMessage.findById(msg._id)).content).toBe('Antiguo');
  });

  test('un guardado fallido devuelve el texto en claro', async () => {
    const msg = await nuevoChat();
    const copia = new ChatMessage({ ...msg.toObject(), content: 'Repetido' });
    await expect(copia.save()).rejects.toThrow(/E11000/);
    expect(copia.content).toBe('Repetido');
  });
});

describe('InspectorCommunication', () => {
  test('cifra cada mensaje, tambien los que se anaden despues', async () => {
    const com = await nuevaComunicacion();
    const leida = await InspectorCommunication.findById(com._id);
    await leida.addMessage({ direction: 'incoming', messageType: 'response', content: 'Segundo' }, null);
    await leida.markDelivered('ABC', null);

    const bruto = await enBruto(InspectorCommunication, com._id);
    expect(bruto.messages).toHaveLength(2);
    bruto.messages.forEach(m => expect(m.content).toMatch(/^v1:/));
    const final = await InspectorCommunication.findById(com._id).lean();
    expect(final.messages.map(m => m.content)).toEqual(['Primero', 'Segundo']);
  });
});

describe('historial de InspectorCommunication', () => {
  test('la respuesta recibida no deja su texto en claro en ningun campo', async () => {
    const com = await nuevaComunicacion();
    await com.receiveResponse({ content: 'Texto reservado', subject: 'Resp.' }, null);
    expect(JSON.stringify(await enBruto(InspectorCommunication, com._id))).not.toContain('Texto reservado');
  });

  test('el guion quita la copia antigua solo si el texto esta en los mensajes', async () => {
    const com = await nuevaComunicacion();
    await InspectorCommunication.collection.updateOne({ _id: com._id }, { $set: { timeline: [
      { action: 'response_received', metadata: { content: 'Primero' } },
      { action: 'response_received', metadata: { content: 'Sin mensaje' } }
    ] } });
    expect((await cifrarMensajes(mongoose.connection.db, { aplicar: true })).inspectorcommunications).toBe(1);
    const { timeline } = await enBruto(InspectorCommunication, com._id);
    expect(timeline.map(e => e.metadata.content)).toEqual([undefined, 'Sin mensaje']);
  });
});

describe('scripts/cifrarMensajes', () => {
  test('cifra lo antiguo, no toca lo cifrado y sin aplicar no escribe', async () => {
    const chat = await nuevoChat();
    const com = await nuevaComunicacion();
    await ChatMessage.collection.updateOne({ _id: chat._id }, { $set: { content: 'Antiguo' } });
    await InspectorCommunication.collection.updateOne({ _id: com._id }, { $set: { 'messages.0.content': 'Viejo' } });

    const { db } = mongoose.connection;
    expect(await cifrarMensajes(db, { aplicar: false })).toEqual({ chatmessages: 1, inspectorcommunications: 1 });
    expect((await enBruto(ChatMessage, chat._id)).content).toBe('Antiguo');

    await cifrarMensajes(db, { aplicar: true });
    expect((await enBruto(ChatMessage, chat._id)).content).toMatch(/^v1:/);
    expect((await ChatMessage.findById(chat._id)).content).toBe('Antiguo');
    expect((await InspectorCommunication.findById(com._id)).messages[0].content).toBe('Viejo');
    expect(await cifrarMensajes(db, { aplicar: true })).toEqual({ chatmessages: 0, inspectorcommunications: 0 });
  });
});
