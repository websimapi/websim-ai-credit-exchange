function App() {
  const room = new WebsimSocket();
  const [credits, setCredits] = React.useState(0);
  const [offeredCredits, setOfferedCredits] = React.useState(0);
  const [error, setError] = React.useState(null);
  const [success, setSuccess] = React.useState(null);
  const [promptRequest, setPromptRequest] = React.useState(null);
  const [pendingRequest, setPendingRequest] = React.useState(null);
  const [incomingRequest, setIncomingRequest] = React.useState(null);

  // Get current offers from the collection
  const offers = React.useSyncExternalStore(
    room.collection('credit_offer').subscribe,
    room.collection('credit_offer').getList
  );

  // Get transactions from the collection
  const transactions = React.useSyncExternalStore(
    room.collection('credit_transaction').subscribe,
    room.collection('credit_transaction').getList
  );

  // Get current peers
  const peers = React.useSyncExternalStore(
    room.party.subscribe,
    () => room.party.peers
  );

  const handleOfferCredits = async () => {
    if (offeredCredits <= 0) {
      setError('Please enter a valid number of credits');
      return;
    }

    try {
      const existingOffers = offers.filter(o => o.username === room.party.client.username);
      for (const offer of existingOffers) {
        await room.collection('credit_offer').delete(offer.id);
      }

      await room.collection('credit_offer').create({
        credits: offeredCredits,
        status: 'available'
      });

      setSuccess('Credits offered successfully!');
      setOfferedCredits(0);
      setTimeout(() => setSuccess(null), 3000);
    } catch (err) {
      setError('Failed to offer credits');
      console.error(err);
    }
  };

  const handleRequestCredits = async (offer) => {
    setPromptRequest({
      targetUsername: offer.username,
      credits: offer.credits,
      offerId: offer.id
    });
  };

  const handleSubmitPrompt = async (prompt) => {
    try {
      room.send({
        type: 'credit_request',
        targetUsername: promptRequest.targetUsername,
        credits: promptRequest.credits,
        requesterUsername: room.party.client.username,
        prompt: prompt,
        offerId: promptRequest.offerId
      });

      setPendingRequest({
        targetUsername: promptRequest.targetUsername,
        prompt: prompt
      });
      setPromptRequest(null);
      setSuccess('Credit request sent!');
      setTimeout(() => setSuccess(null), 3000);
    } catch (err) {
      setError('Failed to send request');
      console.error(err);
    }
  };

  const handleProcessAIRequest = async (data) => {
    try {
      // Show the incoming request modal to the credit owner
      setIncomingRequest(data);
    } catch (err) {
      console.error('Failed to process AI request:', err);
    }
  };

  const handleAcceptRequest = async () => {
    if (!incomingRequest) return;

    try {
      // First, let's handle the API request with better error handling
      const response = await fetch('/api/ai_completion', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({
          prompt: `You are a web development expert who creates client-side code. Respond to the following prompt by generating HTML, CSS, and JavaScript code that can run directly in the browser.

          IMPORTANT RULES:
          - ONLY provide client-side code (HTML, CSS, JavaScript)
          - NO server-side code
          - NO external images or assets
          - Use inline SVG for graphics
          - NO external dependencies or API calls
          - Code must be complete and self-contained
          - Code must run in a sandboxed iframe
          
          FORMAT YOUR RESPONSE EXACTLY LIKE THIS EXAMPLE:
          \`\`\`html 
          <div class="demo">
            <h1>Hello World</h1>
            <!-- More HTML here -->
          </div>
          \`\`\`
          
          \`\`\`css
          .demo {
            /* CSS rules here */
          }
          \`\`\`
          
          \`\`\`javascript
          // JavaScript code here
          \`\`\`
          
          USER PROMPT: ${incomingRequest.prompt}`,
          data: null
        }),
      });
      
      if (!response.ok) {
        throw new Error(`API request failed with status ${response.status}`);
      }

      let result;
      try {
        result = await response.json();
      } catch (err) {
        throw new Error('Invalid JSON response from API');
      }

      if (!result || typeof result.completion !== 'string') {
        throw new Error('Invalid response format from API');
      }

      // Extract the completion text from the response
      const responseText = result.completion;

      // Parse response for HTML/CSS/JS content
      const parsedResponse = parseAIResponse(responseText);

      if (!parsedResponse) {
        throw new Error('Failed to parse AI response');
      }

      // Store the transaction with the parsed response
      await room.collection('credit_transaction').create({
        requester_username: incomingRequest.requesterUsername,
        provider_username: room.party.client.username,
        prompt: incomingRequest.prompt,
        response: responseText,
        parsed_response: parsedResponse,
        credits: incomingRequest.credits,
        status: 'completed'
      });

      // Delete the used offer
      await room.collection('credit_offer').delete(incomingRequest.offerId);

      // Send the response back to the requester
      room.send({
        type: 'credit_response',
        targetUsername: incomingRequest.requesterUsername,
        response: responseText,
        parsed_response: parsedResponse
      });

      setIncomingRequest(null);
      setSuccess('Response sent successfully!');
      setTimeout(() => setSuccess(null), 3000);
    } catch (err) {
      console.error('Error processing request:', err);
      setError(err.message || 'Failed to process request');
      
      // Even if the AI request failed, we should clean up
      try {
        // Delete the offer since there was an error
        if (incomingRequest.offerId) {
          await room.collection('credit_offer').delete(incomingRequest.offerId);
        }
        
        // Store the failed transaction
        await room.collection('credit_transaction').create({
          requester_username: incomingRequest.requesterUsername,
          provider_username: room.party.client.username,
          prompt: incomingRequest.prompt,
          error: err.message,
          status: 'failed',
          credits: incomingRequest.credits
        });

        // Notify the requester of the failure
        room.send({
          type: 'credit_response_error',
          targetUsername: incomingRequest.requesterUsername,
          error: err.message
        });
      } catch (cleanupError) {
        console.error('Error during cleanup:', cleanupError);
      }
      
      setIncomingRequest(null);
      setTimeout(() => setError(null), 3000);
    }
  };

  const handleRejectRequest = () => {
    if (!incomingRequest) return;
    
    room.send({
      type: 'credit_rejected',
      targetUsername: incomingRequest.requesterUsername
    });
    
    setIncomingRequest(null);
  };

  // Function to parse AI response and extract HTML/CSS/JS
  const parseAIResponse = (text) => {
    if (!text || typeof text !== 'string') {
      console.error('Invalid text input to parseAIResponse:', text);
      return null;
    }

    const result = {
      html: [],
      css: [],
      js: [],
      text: []
    };

    try {
      // Look for code blocks with language identifiers
      const codeBlockRegex = /```(\w+)?\n([\s\S]*?)```/g;
      let lastIndex = 0;
      let match;

      while ((match = codeBlockRegex.exec(text)) !== null) {
        // Add any text before this code block
        if (match.index > lastIndex) {
          const beforeText = text.slice(lastIndex, match.index).trim();
          if (beforeText) {
            result.text.push(beforeText);
          }
        }

        const lang = (match[1] || '').toLowerCase();
        const code = match[2].trim();

        if (code) {
          if (lang === 'html') {
            result.html.push(code);
          } else if (lang === 'css') {
            result.css.push(code);
          } else if (lang === 'javascript' || lang === 'js') {
            result.js.push(code);
          } else {
            result.text.push(code);
          }
        }

        lastIndex = match.index + match[0].length;
      }

      // Add any remaining text
      if (lastIndex < text.length) {
        const remainingText = text.slice(lastIndex).trim();
        if (remainingText) {
          result.text.push(remainingText);
        }
      }

      return result;
    } catch (err) {
      console.error('Error parsing AI response:', err);
      return null;
    }
  };

  // Function to render AI response content
  const renderAIResponse = (transaction) => {
    if (!transaction || !transaction.parsed_response) return null;

    const { html = [], css = [], js = [], text = [] } = transaction.parsed_response;

    return (
      <div className="response-container">
        {text.length > 0 && text.map((txt, i) => (
          <div key={`text-${i}`} className="response-text">
            {txt}
          </div>
        ))}

        {html.length > 0 && html.map((htmlContent, i) => {
          const iframeId = `iframe-${transaction.id}-${i}`;
          
          React.useEffect(() => {
            const iframe = document.getElementById(iframeId);
            if (iframe) {
              const doc = iframe.contentDocument;
              doc.open();
              doc.write(`
                <!DOCTYPE html>
                <html>
                  <head>
                    <meta charset="UTF-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1.0">
                    <style>
                      ${css.join('\n')}
                    </style>
                  </head>
                  <body>
                    ${htmlContent}
                    <script>
                      ${js.join('\n')}
                    </script>
                  </body>
                </html>
              `);
              doc.close();
            }
          }, []);

          return (
            <iframe 
              key={`html-${i}`}
              id={iframeId}
              className="response-iframe"
              sandbox="allow-scripts allow-same-origin"
              title={`response-${i}`}
            />
          );
        })}
      </div>
    );
  };

  // Handle incoming messages
  React.useEffect(() => {
    room.onmessage = (event) => {
      const data = event.data;
      if (data.type === 'credit_request' && data.targetUsername === room.party.client.username) {
        handleProcessAIRequest(data);
      } else if (data.type === 'credit_response' && data.targetUsername === room.party.client.username) {
        setPendingRequest(null);
      } else if (data.type === 'credit_rejected' && data.targetUsername === room.party.client.username) {
        setPendingRequest(null);
        setError('Credit request was rejected');
        setTimeout(() => setError(null), 3000);
      }
    };
  }, []);

  return (
    <div className="container">
      <div className="card">
        <h1>AI Credit Exchange</h1>
        <p>Share your AI credits with others in the community</p>
        
        <div className="credit-form">
          <input 
            type="number"
            value={offeredCredits}
            onChange={(e) => setOfferedCredits(parseInt(e.target.value) || 0)}
            placeholder="Credits"
            min="0"
          />
          <button onClick={handleOfferCredits}>Offer Credits</button>
        </div>

        {error && <p className="error">{error}</p>}
        {success && <p className="success">{success}</p>}

        <h2>Available Offers</h2>
        {offers.map(offer => {
          const isOnline = Object.values(peers).some(p => p.username === offer.username);
          
          return (
            <div key={offer.id} className="credit-offer">
              <img 
                src={`https://images.websim.ai/avatar/${offer.username}`}
                alt={offer.username}
                className="avatar"
              />
              <div className="user-info">
                <div>
                  <span className={`status ${isOnline ? 'online' : 'offline'}`}></span>
                  <span className="username">{offer.username}</span>
                </div>
                <div>{offer.credits} credits available</div>
              </div>
              {offer.username !== room.party.client.username && (
                <button 
                  onClick={() => handleRequestCredits(offer)}
                  disabled={!isOnline}
                >
                  Request Credits
                </button>
              )}
            </div>
          );
        })}

        <h2>Recent Transactions</h2>
        {transactions.map(transaction => (
          <div key={transaction.id} className="transaction">
            <div className="transaction-meta">
              From {transaction.provider_username} to {transaction.requester_username}
              <br />
              {new Date(transaction.created_at).toLocaleString()}
            </div>
            <div className="prompt">{transaction.prompt}</div>
            {renderAIResponse(transaction)}
          </div>
        ))}
      </div>

      {promptRequest && (
        <div>
          <div className="modal-backdrop" onClick={() => setPromptRequest(null)} />
          <div className="credit-request-modal">
            <h2>Request Credits</h2>
            <p>Enter your prompt to request {promptRequest.credits} credits from {promptRequest.targetUsername}</p>
            <textarea 
              className="prompt-input"
              placeholder="Enter your prompt here..."
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmitPrompt(e.target.value);
                }
              }}
            />
            <div className="button-group">
              <button onClick={() => setPromptRequest(null)}>Cancel</button>
              <button onClick={(e) => handleSubmitPrompt(e.target.previousElementSibling.value)}>
                Send Request
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingRequest && (
        <div className="credit-request-modal">
          <h2>Request Pending</h2>
          <p>Waiting for response from {pendingRequest.targetUsername}...</p>
          <div className="prompt">{pendingRequest.prompt}</div>
        </div>
      )}

      {incomingRequest && (
        <div>
          <div className="modal-backdrop" onClick={() => setIncomingRequest(null)} />
          <div className="credit-request-modal">
            <h2>Incoming Credit Request</h2>
            <p>
              <strong>{incomingRequest.requesterUsername}</strong> is requesting to use {incomingRequest.credits} credits
            </p>
            <div className="prompt">{incomingRequest.prompt}</div>
            <div className="button-group">
              <button onClick={handleRejectRequest} className="reject-button">Reject</button>
              <button onClick={handleAcceptRequest} className="accept-button">Accept & Process</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

ReactDOM.render(<App />, document.getElementById('root'));