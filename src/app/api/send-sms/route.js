import { NextResponse } from 'next/server';
import twilio from 'twilio';
import { db } from '../../../firebase';
import { collection, addDoc, doc, updateDoc, serverTimestamp } from 'firebase/firestore';

export async function POST(request) {
  try {
    const { to, body, documentId } = await request.json();
    
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_SENDER_NUMBER;

    if (!accountSid || !authToken || !from) {
      console.warn("Twilio credentials are not configured in environment variables.");
      return NextResponse.json({ error: 'Twilio credentials are not configured in environment variables (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SENDER_NUMBER)' }, { status: 500 });
    }

    if (!to || !body) {
      return NextResponse.json({ error: 'Missing to or body parameters' }, { status: 400 });
    }

    // Initialize Twilio SDK Client
    const client = twilio(accountSid, authToken);
    
    // Dispatch SMS via Twilio SDK
    const message = await client.messages.create({
      // body: body,
      body: "sms_order_confirmation",
      to: to,
      from: from
    });

    // Sync status or log message details in Firestore
    try {
      if (documentId) {
        // If triggered via a webhook from an existing Firestore doc, update it
        await updateDoc(doc(db, 'messages', documentId), {
          status: 'sent',
          messageSid: message.sid,
          sentAt: serverTimestamp()
        });
      } else {
        // If called directly, write a new log document to the messages collection
        await addDoc(collection(db, 'messages'), {
          to,
          body,
          status: 'sent',
          messageSid: message.sid,
          timestamp: serverTimestamp()
        });
      }
    } catch (dbError) {
      console.error('Failed to write to Firestore messages collection:', dbError);
      // Don't fail the response since the Twilio SMS was successfully dispatched
    }

    return NextResponse.json({ success: true, messageSid: message.sid });
  } catch (error) {
    console.error('Error in send-sms route via Twilio SDK:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
