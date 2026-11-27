import { NextResponse } from 'next/server';
import twilio from 'twilio';
import { db } from '../../../firebase';
import { collection, addDoc, doc, updateDoc, serverTimestamp } from 'firebase/firestore';

export async function POST(request) {
  try {
    const { to, body, documentId } = await request.json();

    const smsDisabled =
      process.env.NEXT_PUBLIC_DISABLE_NOTIFICATIONS === 'true' ||
      process.env.NEXT_PUBLIC_DISABLE_SMS === 'true' ||
      process.env.DISABLE_SMS_NOTIFICATIONS === 'true';

    if (smsDisabled) {
      console.log(`[SMS API DISABLED via env] Skipped Twilio SMS to ${to || 'unknown'}`);
      return NextResponse.json({
        success: true,
        disabled: true,
        status: 'skipped_via_env'
      });
    }
    
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_SENDER_NUMBER || '+13659773773';

    if (!accountSid || !authToken || !from) {
      console.warn("Twilio credentials are not configured in environment variables.");
      return NextResponse.json({ error: 'Twilio credentials are not configured in environment variables (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SENDER_NUMBER)' }, { status: 500 });
    }

    if (!to || !body) {
      return NextResponse.json({ error: 'Missing to or body parameters' }, { status: 400 });
    }

    // Sanitize and format destination phone number to E.164
    let cleanTo = to.replace(/[^\d+]/g, '');
    if (!cleanTo.startsWith('+')) {
      if (cleanTo.length === 10) cleanTo = '+1' + cleanTo;
      else if (cleanTo.length === 11 && cleanTo.startsWith('1')) cleanTo = '+' + cleanTo;
      else cleanTo = '+' + cleanTo;
    }

    // Initialize Twilio SDK Client
    const client = twilio(accountSid, authToken);
    
    // Dispatch SMS via Twilio SDK using actual message body
    const message = await client.messages.create({
      body: body,
      to: cleanTo,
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

    return NextResponse.json({ 
      success: true, 
      messageSid: message.sid, 
      status: message.status 
    });
  } catch (error) {
    console.error('Error in send-sms route via Twilio SDK:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const sid = searchParams.get('sid') || searchParams.get('messageSid');

    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;

    if (!accountSid || !authToken) {
      return NextResponse.json({ error: 'Twilio credentials not configured' }, { status: 500 });
    }

    if (!sid) {
      return NextResponse.json({ 
        configuredSender: process.env.TWILIO_SENDER_NUMBER || '+13659773773',
        phoneSid: process.env.TWILIO_PHONE_NUMBER_SID || 'PN5b481880ac6979b62b7d5e82fa69e363',
        help: 'Provide ?sid=SM... to check the live delivery status of a message.' 
      });
    }

    const client = twilio(accountSid, authToken);
    const msg = await client.messages(sid).fetch();

    return NextResponse.json({
      sid: msg.sid,
      status: msg.status,
      to: msg.to,
      from: msg.from,
      dateSent: msg.dateSent,
      errorCode: msg.errorCode,
      errorMessage: msg.errorMessage
    });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
