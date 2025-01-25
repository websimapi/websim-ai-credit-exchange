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
      const response = await fetch('/api/ai_completion', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({
          prompt: incomingRequest.prompt,
          data: null
        }),
      });
      
      const result = await response.json();

      // Extract the completion text from the response
      const responseText = result.completion || result.toString();

      // Parse response for HTML/CSS/JS content
      const parsedResponse = parseAIResponse(responseText);

      // Store the transaction with the parsed response
      await room.collection('credit_transaction').create({
        requester_username: incomingRequest.requesterUsername,
        provider_username: room.party.client.username,
        prompt: incomingRequest.prompt,
        response: responseText,
        parsed_response: parsedResponse,
        credits: incomingRequest.credits
      });

      // Delete the used offer
      await room.collection('credit_offer').delete(incomingRequest.offerId);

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
      setError('Failed to process request');
      console.error(err);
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
    const result = {
      html: [],
      css: [],
      js: [],
      text: []
    };

    // Look for code blocks with language identifiers
    const codeBlockRegex = /```(\w+)?\n([\s\S]*?)```/g;
    let lastIndex = 0;
    let match;

    while ((match = codeBlockRegex.exec(text)) !== null) {
      // Add any text before this code block
      if (match.index > lastIndex) {
        result.text.push(text.slice(lastIndex, match.index).trim());
      }

      const lang = match[1]?.toLowerCase();
      const code = match[2].trim();

      if (lang === 'html') {
        result.html.push(code);
      } else if (lang === 'css') {
        result.css.push(code);
      } else if (lang === 'javascript' || lang === 'js') {
        result.js.push(code);
      } else {
        result.text.push(code);
      }

      lastIndex = match.index + match[0].length;
    }

    // Add any remaining text
    if (lastIndex < text.length) {
      result.text.push(text.slice(lastIndex).trim());
    }

    return result;
  };

  // Function to render AI response content
  const renderAIResponse = (transaction) => {
    if (!transaction.response) return null;

    // If it's a string response without parsed content, render directly
    if (typeof transaction.response === 'string' && !transaction.parsed_response) {
      return <div className="response">{transaction.response}</div>;
    }

    // Handle parsed response components
    if (transaction.parsed_response) {
      const { html = [], css = [], js = [], text = [] } = transaction.parsed_response;

      return (
        <div className="response-container">
          {/* Render text content */}
          {text.length > 0 && text.map((txt, i) => (
            <div key={`text-${i}`} className="response">
              {typeof txt === 'string' ? txt : JSON.stringify(txt)}
            </div>
          ))}

          {/* Render HTML content in iframes */}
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
                    </head>
                    <body>
                      ${typeof htmlContent === 'string' ? htmlContent : ''}
                    </body>
                  </html>
                `);
                doc.close();
              }
            }, [htmlContent]);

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

          {/* Apply CSS */}
          {css.length > 0 && css.map((cssContent, i) => {
            const styleId = `style-${transaction.id}-${i}`;
            React.useEffect(() => {
              let styleElement = document.getElementById(styleId);
              if (!styleElement) {
                styleElement = document.createElement('style');
                styleElement.id = styleId;
                document.head.appendChild(styleElement);
              }
              styleElement.textContent = typeof cssContent === 'string' ? cssContent : '';
              return () => styleElement.remove();
            }, [cssContent]);
            return null;
          })}

          {/* Execute JavaScript */}
          {js.length > 0 && js.map((jsContent, i) => {
            React.useEffect(() => {
              try {
                if (typeof jsContent === 'string') {
                  // Create a new function to execute the code in a separate scope
                  const executeJS = new Function(jsContent);
                  executeJS();
                }
              } catch (error) {
                console.error('Error executing JavaScript:', error);
              }
            }, [jsContent]);
            return null;
          })}
        </div>
      );
    }

    // Fallback for unexpected response format
    return (
      <div className="response">
        {typeof transaction.response === 'string' 
          ? transaction.response 
          : JSON.stringify(transaction.response, null, 2)}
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